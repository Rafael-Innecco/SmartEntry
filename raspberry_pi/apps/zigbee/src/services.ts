import { performance } from "node:perf_hooks"
import { setTimeout as delay } from "node:timers/promises"

import {
  addAccessEvent,
  deleteUser,
  getUser,
  listUsers,
  mergeSlotsFromLock,
  updateUserName,
  upsertUser,
  type SmartEntryDb,
} from "@workspace/db"
import type { NewUser, User } from "@workspace/shared"

import {
  ConflictError,
  LockBusyError,
  LockRejectedError,
  LockTimeoutError,
  LockUnreachableError,
  NotFoundError,
  SyncRequiredError,
} from "./errors.js"
import type { LockTransport } from "./lock-transport.js"
import { buildOtpauthUri, generateTotpSecret } from "./totp.js"

const STATUS_POLL_INTERVAL_MS = 1_000
const STATUS_POLL_TIMEOUT_MS = 850

function now(): string {
  return new Date().toISOString()
}

async function withTimeout<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LockTimeoutError()), ms)
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Every write goes to the lock first and only touches the replica after the
 * lock confirms. A write that times out may still land on the lock later;
 * the next sync reconciles it.
 */
export function createServices(
  db: SmartEntryDb,
  lock: LockTransport,
  lockTimeoutMs: number
) {
  const ask = <T>(operation: Promise<T>) =>
    withTimeout(operation, lockTimeoutMs)
  let busy = false
  let syncRequired = false
  let statusPoll: Promise<boolean | null> | undefined
  let activeStatusPoll: Promise<void> | undefined
  let lastPollStarted = -Infinity
  let lockResponded: boolean | null = null

  function assertAvailable(requireSync = true): void {
    if (busy) throw new LockBusyError()
    if (requireSync && (syncRequired || lock.requiresSync?.()))
      throw new SyncRequiredError()
  }

  // Keep the gate until the underlying operation settles, even after HTTP 504.
  // Releasing it at the timeout would allow a late write to overwrite a new one.
  async function exclusive<T>(
    operation: () => Promise<T>,
    uncertainWrite = false,
    requireSync = true
  ): Promise<T> {
    assertAvailable(requireSync)
    busy = true
    const pending = Promise.resolve().then(async () => {
      // Wait for the short read already on the radio. The gate prevents new reads.
      await activeStatusPoll?.catch(() => undefined)
      return operation()
    })
    void pending.then(
      () => {
        busy = false
      },
      () => {
        busy = false
      }
    )
    try {
      return await ask(pending)
    } catch (err) {
      if (uncertainWrite && err instanceof LockTimeoutError) syncRequired = true
      throw err
    }
  }

  async function pollStatus(): Promise<boolean | null> {
    const remaining = STATUS_POLL_INTERVAL_MS - (performance.now() - lastPollStarted)
    if (remaining > 0) await delay(Math.ceil(remaining))
    if (busy) return lockResponded

    lastPollStarted = performance.now()
    activeStatusPoll = lock.pollStatus(STATUS_POLL_TIMEOUT_MS)
    try {
      await activeStatusPoll
      lockResponded = true
    } catch (error) {
      if (error instanceof LockBusyError) return lockResponded
      if (
        !(error instanceof LockTimeoutError) &&
        !(error instanceof LockUnreachableError) &&
        !(error instanceof LockRejectedError)
      ) {
        throw error
      }
      lockResponded = false
    } finally {
      activeStatusPoll = undefined
    }
    return lockResponded
  }

  return {
    async pollStatus(): Promise<boolean | null> {
      if (statusPoll) return statusPoll
      if (busy) return lockResponded
      statusPoll = pollStatus().finally(() => {
        statusPoll = undefined
      })
      return statusPoll
    },

    async unlock(): Promise<void> {
      try {
        await exclusive(() => lock.unlock(), false, false)
        addAccessEvent(
          db,
          { slot: null, method: "remote", result: "success" },
          now()
        )
      } catch (err) {
        addAccessEvent(
          db,
          { slot: null, method: "remote", result: "failure" },
          now()
        )
        throw err
      }
    },

    async lock(): Promise<void> {
      await exclusive(() => lock.lock(), false, false)
    },

    async registerUser({
      id,
      name,
    }: NewUser): Promise<{ user: User; totpUri: string }> {
      return exclusive(async () => {
        if (getUser(db, id))
          throw new ConflictError(`slot ${id} is already in use`)
        const secret = generateTotpSecret()
        await lock.setUser(id, secret, name)
        const confirmedAt = now()
        const user: User = {
          id,
          name,
          hasTotp: true,
          hasRfid: false,
          createdAt: confirmedAt,
          syncedAt: confirmedAt,
        }
        // Do not save a credential whose QR was already lost to an HTTP timeout.
        if (!syncRequired) {
          upsertUser(db, user)
          lock.confirmReplica?.()
        }
        return { user, totpUri: buildOtpauthUri(name, secret) }
      }, true)
    },

    renameUser(id: number, name: string): User {
      assertAvailable()
      if (!updateUserName(db, id, name))
        throw new NotFoundError(`no user in slot ${id}`)
      return getUser(db, id) as User
    },

    async removeUser(id: number): Promise<void> {
      return exclusive(async () => {
        if (!getUser(db, id)) throw new NotFoundError(`no user in slot ${id}`)
        await lock.clearUser(id)
        if (!syncRequired) {
          deleteUser(db, id)
          lock.confirmReplica?.()
        }
      }, true)
    },

    async sync(): Promise<{ users: User[]; syncedAt: string }> {
      return exclusive(
        async () => {
          const slots = await lock.listSlots()
          const syncedAt = now()
          mergeSlotsFromLock(db, slots, syncedAt)
          lock.confirmReplica?.()
          syncRequired = false
          return { users: listUsers(db), syncedAt }
        },
        false,
        false
      )
    },
  }
}

export type Services = ReturnType<typeof createServices>

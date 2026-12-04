import { randomBytes } from "node:crypto"
import { performance } from "node:perf_hooks"
import { setTimeout as delay } from "node:timers/promises"

import {
  isLockSyncRequired,
  nextHmacCounter,
  setLockSyncRequired,
  type SmartEntryDb,
} from "@workspace/db"
import {
  LOCK_SLOT_COUNT,
  slotIdSchema,
  type AccessEvent,
  type LockSlot,
  type LockStatus,
} from "@workspace/shared"

import {
  LockBusyError,
  LockRejectedError,
  LockTimeoutError,
  LockUnreachableError,
} from "./errors.js"
import {
  Command,
  Event,
  MAX_NAME_BYTES,
  NO_SLOT,
  TOTP_SECRET_BYTES,
  decodePacket,
  encodePacket,
  type Packet,
} from "./lock-protocol.js"
import type { LockTransport } from "./lock-transport.js"
import { requireTrustedTime, type TrustedClock } from "./trusted-clock.js"

const REQUEST_TIMEOUT_MS = 10_000
const RETRY_INTERVAL_MS = 500

export interface LockRadio {
  isReady(): boolean
  send(payload: Buffer, signal: AbortSignal, timeoutMs: number): Promise<void>
  onPacket(handler: (payload: Buffer) => void): void
  onDisconnect(handler: () => void): void
}

interface Pending {
  packet: Packet
  finish: (error?: Error, data?: Buffer) => void
}

/** Proposed v1 implementation; never treats a radio ACK as application success. */
export class ZigbeeLockTransport implements LockTransport {
  private session = randomBytes(8)
  private eventSequence = 0
  private eventsEnabled = false
  private restoreEventSession = false
  private lastSeen = -Infinity
  private pending?: Pending
  private busy = false
  private statusHandler?: (status: LockStatus) => void
  private accessHandler?: (event: AccessEvent) => void

  constructor(
    private readonly options: {
      db: SmartEntryDb
      radio: LockRadio
      key: Buffer
      ieee: string
      clock: TrustedClock
      timeoutMs?: number
      retryIntervalMs?: number
      monotonicNow?: () => number
    }
  ) {
    if (options.key.length !== 32 || !/^0x[0-9a-f]{16}$/.test(options.ieee)) {
      throw new Error("Invalid lock authentication configuration")
    }
    setLockSyncRequired(options.db, true)
    options.radio.onPacket((payload) => this.receive(payload))
    options.radio.onDisconnect(() => this.invalidate())
  }

  private now(): number {
    return (this.options.monotonicNow ?? (() => performance.now()))()
  }
  isConnected(): boolean {
    return this.options.radio.isReady() && this.now() - this.lastSeen < 90_000
  }
  requiresSync(): boolean {
    return isLockSyncRequired(this.options.db)
  }
  confirmReplica(): void {
    setLockSyncRequired(this.options.db, false)
  }
  onStatusPush(handler: (status: LockStatus) => void): void {
    this.statusHandler = handler
  }
  onAccessEvent(handler: (event: AccessEvent) => void): void {
    this.accessHandler = handler
  }

  invalidate(): void {
    this.session = randomBytes(8)
    this.eventsEnabled = false
    this.restoreEventSession = false
    this.eventSequence = 0
    this.lastSeen = -Infinity
    setLockSyncRequired(this.options.db, true)
    // A command may already have arrived: force recovery rather than claiming no delivery.
    this.pending?.finish(new LockTimeoutError())
  }

  private async request(
    opcode: number,
    slot: number,
    data: Buffer = Buffer.alloc(0),
    pollTimeoutMs?: number
  ): Promise<Buffer> {
    if (this.busy) throw new LockBusyError()
    if (!this.options.radio.isReady()) throw new LockUnreachableError()
    this.busy = true
    try {
      if (opcode === Command.listSlots) {
        // A fresh challenge also recovers event sequencing after a lock reboot.
        this.session = randomBytes(8)
        this.eventsEnabled = false
        this.eventSequence = 0
        this.restoreEventSession = false
      }
      const deadline =
        opcode === Command.listSlots || opcode === Command.readStatus
          ? 0
          : (await requireTrustedTime(this.options.clock)) +
            REQUEST_TIMEOUT_MS / 1_000
      if (!this.options.radio.isReady()) throw new LockUnreachableError()
      if (opcode === Command.setUser || opcode === Command.clearUser) {
        setLockSyncRequired(this.options.db, true)
      }
      const packet: Packet = {
        kind: 0,
        opcode,
        slot,
        counter: opcode === Command.readStatus ? 0 : nextHmacCounter(this.options.db),
        session: opcode === Command.readStatus ? randomBytes(8) : Buffer.from(this.session),
        deadline,
        data,
      }
      const wire = encodePacket(packet, this.options.key, this.options.ieee)
      return await new Promise<Buffer>((resolve, reject) => {
        const abort = new AbortController()
        const timeoutMs = pollTimeoutMs ?? this.options.timeoutMs ?? REQUEST_TIMEOUT_MS
        const intervalMs = pollTimeoutMs ?? this.options.retryIntervalMs ?? RETRY_INTERVAL_MS
        const expiresAt = performance.now() + timeoutMs
        const timer = setTimeout(
          () => finish(new LockTimeoutError()),
          timeoutMs
        )
        const finish = (error?: Error, response?: Buffer) => {
          if (this.pending?.packet !== packet) return
          this.pending = undefined
          clearTimeout(timer)
          abort.abort()
          if (error) reject(error)
          else resolve(response!)
        }
        this.pending = { packet, finish }
        void this.sendUntilConfirmed(wire, expiresAt, intervalMs, abort.signal).catch(() => {
          if (!abort.signal.aborted) finish(new LockTimeoutError())
        })
      })
    } finally {
      this.busy = false
    }
  }

  private async sendUntilConfirmed(
    wire: Buffer,
    expiresAt: number,
    intervalMs: number,
    signal: AbortSignal
  ): Promise<void> {
    while (!signal.aborted) {
      const now = performance.now()
      const remainingMs = expiresAt - now
      if (remainingMs <= 0) return
      const radioTimeoutMs = Math.max(1, Math.floor(Math.min(intervalMs, remainingMs)))
      try {
        // Even a failed send may have reached the lock. Keep the signed bytes
        // and counter identical so the lock can replay its cached response.
        await this.options.radio.send(wire, signal, radioTimeoutMs)
      } catch {
        // Wait for a signed reply or try again while the request is pending.
      }
      if (signal.aborted) return
      const waitMs = now + intervalMs - performance.now()
      if (waitMs > 0) await delay(waitMs, undefined, { signal })
    }
  }

  async listSlots(): Promise<LockSlot[]> {
    const data = await this.request(Command.listSlots, NO_SLOT)
    const count = data[1]!
    return Array.from(data.subarray(2, 2 + count), (id) => ({
      id,
      hasTotp: true,
      hasRfid: false,
    }))
  }

  async pollStatus(timeoutMs: number): Promise<void> {
    if (this.restoreEventSession) {
      await this.request(Command.listSlots, NO_SLOT, Buffer.alloc(0), timeoutMs)
      return
    }
    const data = await this.request(Command.readStatus, NO_SLOT, this.session, timeoutMs)
    this.restoreEventSession = !this.eventsEnabled || data[1] === 0
  }

  async setUser(slot: number, secret: Uint8Array, name: string): Promise<void> {
    this.validateSlot(slot)
    if (secret.length !== TOTP_SECRET_BYTES)
      throw new Error("TOTP secret must contain 32 bytes")

    const nameBuf = Buffer.alloc(MAX_NAME_BYTES)
    const nameLength = nameBuf.write(name.trim(), "utf8")
    const data = Buffer.concat([
      secret,
      Buffer.from([nameLength]),
      nameBuf.subarray(0, nameLength),
    ])

    await this.request(Command.setUser, slot, data)
  }

  async clearUser(slot: number): Promise<void> {
    this.validateSlot(slot)
    await this.request(Command.clearUser, slot)
  }

  async unlock(): Promise<void> {
    await this.request(Command.unlock, NO_SLOT)
  }

  async lock(): Promise<void> {
    await this.request(Command.lock, NO_SLOT)
  }

  private validateSlot(slot: number): void {
    if (!slotIdSchema.safeParse(slot).success)
      throw new Error("Invalid lock slot")
  }

  private pushStatus(locked: number): void {
    this.statusHandler?.({
      locked: locked === 1,
      updatedAt: new Date().toISOString(),
    })
  }

  private receive(wire: Buffer): void {
    let packet: Packet
    try {
      packet = decodePacket(wire, this.options.key, this.options.ieee)
    } catch {
      return
    }
    if (packet.kind === 1) {
      const pending = this.pending
      if (
        !pending ||
        !packet.session.equals(pending.packet.session) ||
        ["opcode", "slot", "counter", "deadline"].some(
          (field) =>
            packet[field as "opcode"] !== pending.packet[field as "opcode"]
        )
      )
        return
      const result = packet.data[0]
      if (result === undefined || result > 7) return
      if (result !== 0) {
        if (packet.data.length !== 1) return
        this.lastSeen = this.now()
        pending.finish(new LockRejectedError(result))
        return
      }
      const data = packet.data.subarray(1)
      if (packet.opcode === Command.listSlots) {
        const count = data[1]!
        const slots = data.subarray(2, 2 + count)
        const padding = data.subarray(2 + count)
        if (
          data.length !== 2 + LOCK_SLOT_COUNT ||
          data[0]! > 1 ||
          count > LOCK_SLOT_COUNT ||
          slots.some((id) => id >= LOCK_SLOT_COUNT) ||
          new Set(slots).size !== count ||
          padding.some((id) => id !== NO_SLOT)
        )
          return
        this.eventsEnabled = true
        this.pushStatus(data[0]!)
      } else if (packet.opcode === Command.readStatus) {
        if (data.length !== 2 || data[0]! > 1 || data[1]! > 1) return
        this.pushStatus(data[0]!)
      } else if (packet.opcode === Command.unlock || packet.opcode === Command.lock) {
        const locked = packet.opcode === Command.lock ? 1 : 0
        if (data.length !== 1 || data[0] !== locked) return
        this.pushStatus(locked)
      } else if (data.length !== 0) return
      this.lastSeen = this.now()
      pending.finish(undefined, data)
    } else if (
      packet.kind === 2 &&
      packet.session.equals(this.session) &&
      this.eventsEnabled &&
      packet.deadline === 0 &&
      packet.counter > this.eventSequence
    ) {
      if (packet.opcode === Event.status) {
        if (
          packet.slot !== NO_SLOT ||
          packet.data.length !== 1 ||
          packet.data[0]! > 1
        )
          return
        this.eventSequence = packet.counter
        this.lastSeen = this.now()
        this.pushStatus(packet.data[0]!)
      } else if (packet.opcode === Event.access) {
        if (
          packet.data.length !== 2 ||
          packet.data[0]! > 1 ||
          packet.data[1]! > 1
        )
          return
        this.eventSequence = packet.counter
        this.lastSeen = this.now()
        this.accessHandler?.({
          slot: packet.slot === NO_SLOT ? null : packet.slot,
          method: packet.data[0] === 0 ? "totp" : "rfid",
          result: packet.data[1] === 0 ? "success" : "failure",
        })
      }
    }
  }
}

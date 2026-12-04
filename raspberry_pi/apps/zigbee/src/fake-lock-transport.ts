import { setTimeout as sleep } from "node:timers/promises"

import type { AccessEvent, LockSlot, LockStatus } from "@workspace/shared"

import { LockTimeoutError, LockUnreachableError } from "./errors.js"
import type { LockTransport } from "./lock-transport.js"

export interface FakeLockBehavior {
  /** Added to every round trip, to exercise timeouts. */
  delayMs?: number
  /** Every round trip fails with LockUnreachableError. */
  unreachable?: boolean
}

export interface FakeLockTransport extends LockTransport {
  configure(behavior: FakeLockBehavior): void
  /** Simulates the lock reporting a keypad/RFID attempt. */
  emitAccessEvent(event: AccessEvent): void
}

/**
 * In-memory stand-in for the real ZigBee link, so the HTTP API and apps/web
 * can be built and tested before ZigBee communication with the lock is
 * validated. Swap for a zigbee-herdsman-backed LockTransport once ready.
 */
export function createFakeLockTransport(
  options: { initialSlots?: LockSlot[]; initiallyLocked?: boolean } = {}
): FakeLockTransport {
  const slots = new Map(options.initialSlots?.map((slot) => [slot.id, slot] as const))
  let locked = options.initiallyLocked ?? true
  let behavior: FakeLockBehavior = {}
  let statusHandler: ((status: LockStatus) => void) | undefined
  let accessHandler: ((event: AccessEvent) => void) | undefined

  async function roundTrip(timeoutMs = Infinity): Promise<void> {
    const delayMs = behavior.delayMs ?? 0
    if (delayMs) await sleep(Math.min(delayMs, timeoutMs))
    if (delayMs >= timeoutMs) throw new LockTimeoutError()
    if (behavior.unreachable) throw new LockUnreachableError()
  }

  function pushStatus(): void {
    statusHandler?.({ locked, updatedAt: new Date().toISOString() })
  }

  return {
    isConnected: () => !behavior.unreachable,

    async pollStatus(timeoutMs) {
      await roundTrip(timeoutMs)
      pushStatus()
    },

    async listSlots() {
      await roundTrip()
      pushStatus()
      return [...slots.values()].sort((a, b) => a.id - b.id)
    },

    async setUser(slot: number, secret: Uint8Array, name: string) {
      await roundTrip()
      slots.set(slot, { id: slot, hasTotp: true, hasRfid: false })
    },

    async clearUser(slot) {
      await roundTrip()
      slots.delete(slot)
    },

    async unlock() {
      await roundTrip()
      locked = false
      pushStatus()
    },

    async lock() {
      await roundTrip()
      locked = true
      pushStatus()
    },

    onStatusPush(handler) {
      statusHandler = handler
    },

    onAccessEvent(handler) {
      accessHandler = handler
    },

    configure(next) {
      behavior = next
    },

    emitAccessEvent(event) {
      accessHandler?.(event)
    },
  }
}

import assert from "node:assert/strict"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"

import { createDb, isLockSyncRequired, listUsers } from "@workspace/db"

import {
  ClockUnsyncedError,
  LockBusyError,
  LockRejectedError,
  LockTimeoutError,
  SyncRequiredError,
} from "./errors.js"
import {
  Command,
  Event,
  NO_SLOT,
  decodePacket,
  encodePacket,
  type Packet,
} from "./lock-protocol.js"
import { createServices } from "./services.js"
import { ZigbeeLockTransport, type LockRadio } from "./zigbee-lock-transport.js"

const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i))
const ieee = "0x00124b0000000001"

/** Independent application state: counter/deadline rules are checked before effects. */
function bench({ timeoutMs = 40, retryIntervalMs }: {
  timeoutMs?: number
  retryIntervalMs?: number
} = {}) {
  const db = createDb(":memory:")
  const slots = new Map<number, Buffer>()
  const sent: Packet[] = []
  const wires: Buffer[] = []
  let receive: (wire: Buffer) => void = () => {}
  let disconnect: () => void = () => {}
  let ready = true
  let ntp = true
  let unix = 1_800_000_000
  let monotonic = 0
  let lastCounter = 0
  let lastResponse: number[] | undefined
  let eventSession: Buffer | undefined
  let opens = 0
  let queued = false
  let drop = false
  let dropNextResponse = false
  let missedSends = 0
  const respond = (request: Packet, data: number[]) =>
    receive(
      encodePacket(
        {
          ...request,
          kind: 1,
          data: Buffer.from(data),
        },
        key,
        ieee
      )
    )
  function deliver(request: Packet) {
    if (request.opcode === Command.readStatus) {
      if (!drop) respond(request, [0, 1, Number(eventSession?.equals(request.data) ?? false)])
      return
    }
    if (request.counter === lastCounter && lastResponse) {
      if (!drop) respond(request, lastResponse)
      return
    }
    if (request.counter <= lastCounter) return respond(request, [5])
    if (
      request.opcode !== Command.listSlots &&
      (request.deadline <= unix || request.deadline > unix + 10)
    )
      return respond(request, [4])
    lastCounter = request.counter // Persist before effects/ack, also for listSlots.
    let data: number[] = [0]
    if (request.opcode === Command.listSlots) {
      eventSession = request.session
      const occupiedSlots = [...slots.keys()]
      data = [
        0,
        1,
        occupiedSlots.length,
        ...occupiedSlots,
        ...Array<number>(10 - occupiedSlots.length).fill(NO_SLOT),
      ]
    } else if (request.opcode === Command.setUser) {
      if (slots.has(request.slot)) data = [1]
      else slots.set(request.slot, Buffer.from(request.data))
    } else if (request.opcode === Command.clearUser) {
      if (!slots.delete(request.slot)) data = [2]
    } else if (request.opcode === Command.unlock) {
      opens++
      data = [0, 0]
    }
    lastResponse = data
    if (!drop && !dropNextResponse) respond(request, data)
    dropNextResponse = false
  }
  const radio: LockRadio = {
    isReady: () => ready,
    onPacket: (handler) => {
      receive = handler
    },
    onDisconnect: (handler) => {
      disconnect = handler
    },
    async send(wire, signal) {
      signal.throwIfAborted()
      const packet = decodePacket(wire, key, ieee)
      sent.push(packet)
      wires.push(Buffer.from(wire))
      if (missedSends > 0) {
        missedSends--
        throw new Error("No radio confirmation")
      }
      if (!queued) deliver(packet)
    },
  }
  const create = () =>
    new ZigbeeLockTransport({
      db,
      radio,
      key,
      ieee,
      clock: { unixSeconds: async () => (ntp ? unix : undefined) },
      timeoutMs,
      retryIntervalMs,
      monotonicNow: () => monotonic,
    })
  const lock = create()
  return {
    db,
    slots,
    sent,
    wires,
    lock,
    create,
    deliver,
    respond,
    services: createServices(db, lock, 1000),
    get opens() {
      return opens
    },
    set queued(value: boolean) {
      queued = value
    },
    set drop(value: boolean) {
      drop = value
    },
    set dropNextResponse(value: boolean) {
      dropNextResponse = value
    },
    set missedSends(value: number) {
      missedSends = value
    },
    set unix(value: number) {
      unix = value
    },
    set ntp(value: boolean) {
      ntp = value
    },
    set monotonic(value: number) {
      monotonic = value
    },
    event(packet: Packet) {
      receive(encodePacket(packet, key, ieee))
    },
    raw(wire: Buffer) {
      receive(wire)
    },
    disconnect() {
      ready = false
      disconnect()
    },
    reconnect() {
      ready = true
    },
  }
}

test("status reads use independent challenges and restore events after a missing session", async () => {
  const b = bench()
  b.ntp = false
  try {
    await b.lock.pollStatus(100)
    await b.lock.pollStatus(100)
    await b.lock.pollStatus(100)

    const [first, recovery, next] = b.sent
    assert.equal(first?.opcode, Command.readStatus)
    assert.equal(recovery?.opcode, Command.listSlots)
    assert.equal(recovery?.counter, 1)
    assert.equal(next?.opcode, Command.readStatus)
    assert.equal(next?.counter, 0)
    assert.notDeepEqual(next?.session, first?.session)
    assert.deepEqual(next?.data, recovery?.session)
    assert.equal(isLockSyncRequired(b.db), true)

    b.queued = true
    const latest = b.lock.pollStatus(100)
    b.respond(next!, [0, 1, 1])
    await assert.rejects(latest, LockTimeoutError)
  } finally {
    b.db.close()
  }
})

test("real services sync/register/unlock/remove require signed confirmations and commit recovery marker", async () => {
  const b = bench()
  try {
    await assert.rejects(
      b.services.registerUser({ id: 0, name: "Ana" }),
      SyncRequiredError
    )
    await b.services.sync()
    assert.equal(isLockSyncRequired(b.db), false)
    const created = await b.services.registerUser({ id: 0, name: "Ana" })
    assert.equal(
      new URL(created.totpUri).searchParams.get("secret")?.length,
      52
    )
    const payload = b.slots.get(0)
    assert.ok(payload)
    assert.equal(payload.length, 36)
    assert.deepEqual(
      payload.subarray(32),
      Buffer.from([3, ...Buffer.from("Ana")])
    )
    assert.equal(listUsers(b.db)[0]?.name, "Ana")
    assert.equal(isLockSyncRequired(b.db), false)
    await b.services.unlock()
    assert.equal(b.opens, 1)
    await b.services.removeUser(0)
    assert.equal(listUsers(b.db).length, 0)
    assert.equal(b.slots.size, 0)
    assert.deepEqual(
      b.sent.map((p) => p.counter),
      [1, 2, 3, 4]
    )
  } finally {
    b.db.close()
  }
})

test("registration retries the same signed frame until the lock wakes", async () => {
  const b = bench({ timeoutMs: 500, retryIntervalMs: 10 })
  try {
    await b.services.sync()
    b.missedSends = 2
    const registered = await b.services.registerUser({ id: 1, name: "Ana" })
    assert.equal(registered.user.id, 1)
    assert.deepEqual(listUsers(b.db).map((user) => user.id), [1])
    const [, first, second, third] = b.wires
    assert.ok(first && second && third)
    assert.deepEqual(second, first)
    assert.deepEqual(third, first)
    await delay(30)
    assert.equal(b.wires.length, 4)
  } finally {
    b.db.close()
  }
})

test("retry recovers a lost unlock response without actuating again", async () => {
  const b = bench({ timeoutMs: 500, retryIntervalMs: 10 })
  try {
    await b.services.sync()
    b.dropNextResponse = true
    await b.services.unlock()
    assert.equal(b.opens, 1)
    assert.ok(b.wires[1] && b.wires[2])
    assert.deepEqual(b.wires[2], b.wires[1])
    assert.equal(b.wires.length, 3)
  } finally {
    b.db.close()
  }
})

test("retry stops when the confirmation window expires", async () => {
  const b = bench({ timeoutMs: 80, retryIntervalMs: 10 })
  try {
    b.missedSends = Infinity
    await assert.rejects(b.lock.listSlots(), LockTimeoutError)
    const sendCount = b.wires.length
    assert.ok(sendCount > 1)
    assert.ok(b.wires.every((wire) => wire.equals(b.wires[0]!)))
    await delay(30)
    assert.equal(b.wires.length, sendCount)
  } finally {
    b.db.close()
  }
})

test("lost registration ACK survives a new transport and sync recovers the committed slot", async () => {
  const b = bench()
  try {
    await b.services.sync()
    b.drop = true
    await assert.rejects(
      b.services.registerUser({ id: 2, name: "Ana" }),
      LockTimeoutError
    )
    assert.equal(listUsers(b.db).length, 0)
    assert.equal(b.slots.has(2), true)
    const restarted = b.create()
    const services = createServices(b.db, restarted, 1000)
    assert.equal(restarted.requiresSync(), true)
    await assert.rejects(
      services.registerUser({ id: 1, name: "Bia" }),
      SyncRequiredError
    )
    b.drop = false
    await services.sync()
    assert.equal(listUsers(b.db)[0]?.id, 2)
    assert.equal(restarted.requiresSync(), false)
    assert.ok(b.sent[2]!.counter > b.sent[1]!.counter)
  } finally {
    b.db.close()
  }
})

test("sync waits for a valid slot list before reconciling users", async () => {
  const b = bench()
  try {
    b.slots.set(0, Buffer.alloc(32))
    b.slots.set(9, Buffer.alloc(32))
    await b.services.sync()
    b.queued = true
    const sync = b.services.sync()
    await new Promise((resolve) => setImmediate(resolve))
    const request = b.sent.at(-1)!
    const padding = Array<number>(8).fill(NO_SLOT)
    b.respond(request, [0, 1, 11, 0, 9, ...padding])
    b.respond(request, [0, 1, 2, 9, 9, ...padding])
    b.respond(request, [0, 1, 2, 9, 42, ...padding])
    b.respond(request, [0, 1, 1, 0, 9, ...padding])
    b.slots.delete(0)
    b.deliver(request)
    const { users } = await sync
    assert.deepEqual(users.map((user) => user.id), [9])
  } finally {
    b.db.close()
  }
})

test("expired queued unlock never actuates; newer sync also fences delayed commands", async () => {
  const b = bench()
  try {
    await b.services.sync()
    b.queued = true
    await assert.rejects(b.lock.unlock(), LockTimeoutError)
    const old = b.sent[1]!
    b.unix = old.deadline + 1
    b.deliver(old)
    assert.equal(b.opens, 0)
    b.queued = false
    await b.services.sync()
    b.unix = old.deadline - 1 // Even with a clock adjustment, the counter fences it.
    b.deliver(old)
    assert.equal(b.opens, 0)
  } finally {
    b.db.close()
  }
})

test("no NTP means no mutating transmission, while read-only reconciliation remains available", async () => {
  const b = bench()
  try {
    b.ntp = false
    await assert.rejects(b.lock.unlock(), ClockUnsyncedError)
    await assert.rejects(
      b.lock.setUser(0, Buffer.alloc(32), "Ana"),
      ClockUnsyncedError
    )
    assert.equal(b.sent.length, 0)
    await b.services.sync()
    assert.equal(b.sent.length, 1)
    b.ntp = true
    await b.lock.unlock()
    assert.equal(b.opens, 1)
  } finally {
    b.db.close()
  }
})

test("tampered, wrong-counter and wrong-session responses cannot complete a pending operation", async () => {
  const b = bench()
  try {
    await b.services.sync()
    b.queued = true
    const pending = b.lock.unlock()
    await new Promise((resolve) => setImmediate(resolve))
    const request = b.sent.at(-1)!
    const response: Packet = { ...request, kind: 1, data: Buffer.from([0, 0]) }
    const tampered = encodePacket(response, key, ieee)
    tampered[tampered.length - 1]! ^= 1
    b.raw(tampered)
    b.event({ ...response, counter: request.counter + 1 })
    b.event({ ...response, session: Buffer.alloc(8, 0xaa) })
    await assert.rejects(b.lock.clearUser(0), LockBusyError)
    await assert.rejects(pending, LockTimeoutError)
    assert.equal(b.opens, 0)
  } finally {
    b.db.close()
  }
})

test("authenticated events reject replay and old sessions; connection expires without fresh evidence", async () => {
  const b = bench()
  try {
    const events: unknown[] = []
    b.lock.onAccessEvent((event) => events.push(event))
    assert.equal(b.lock.isConnected(), false)
    await b.services.sync()
    const event: Packet = {
      ...b.sent[0]!,
      kind: 2,
      opcode: Event.access,
      slot: 3,
      counter: 1,
      deadline: 0,
      data: Buffer.from([0, 0]),
    }
    b.event(event)
    b.event(event)
    assert.equal(events.length, 1)
    assert.equal(b.lock.isConnected(), true)
    b.monotonic = 90_001
    assert.equal(b.lock.isConnected(), false)
    b.disconnect()
    b.reconnect()
    await b.services.sync()
    b.event({ ...event, counter: 2 })
    assert.equal(events.length, 1)
    assert.notDeepEqual(b.sent.at(-1)!.session, event.session)
  } finally {
    b.db.close()
  }
})

test("authenticated lock rejection is distinct from delivery timeout", async () => {
  const b = bench()
  try {
    await b.services.sync()
    b.queued = true
    const pending = b.lock.unlock()
    await new Promise((resolve) => setImmediate(resolve))
    b.respond(b.sent.at(-1)!, [7])
    await assert.rejects(pending, LockRejectedError)
  } finally {
    b.db.close()
  }
})

test("lock sends opcode 7 without a slot or payload and confirms the locked state", async () => {
  const b = bench({ timeoutMs: 500 })
  try {
    const states: boolean[] = []
    b.lock.onStatusPush((status) => states.push(status.locked))
    await b.services.unlock()
    b.queued = true
    const pending = b.services.lock()
    await new Promise((resolve) => setImmediate(resolve))
    const request = b.sent.at(-1)!
    assert.equal(request.opcode, 7)
    assert.equal(request.slot, 0xff)
    assert.equal(request.data.length, 0)
    b.respond(request, [0, 0])
    assert.deepEqual(states, [false])
    b.respond(request, [0, 1])
    await pending
    assert.deepEqual(states, [false, true])
  } finally {
    b.db.close()
  }
})

test("a relock event after unlock ACK is not overwritten by the promise continuation", async () => {
  const b = bench()
  try {
    const states: boolean[] = []
    b.lock.onStatusPush((status) => states.push(status.locked))
    await b.services.sync()
    b.queued = true
    const pending = b.lock.unlock()
    await new Promise((resolve) => setImmediate(resolve))
    const request = b.sent.at(-1)!
    b.respond(request, [0, 0])
    b.event({
      ...request,
      kind: 2,
      opcode: Event.status,
      counter: 1,
      deadline: 0,
      data: Buffer.from([1]),
    })
    await pending
    assert.deepEqual(states, [true, false, true])
  } finally {
    b.db.close()
  }
})

import assert from "node:assert/strict";
import { test } from "node:test";
import { SyncOutbox, type SyncQueueEntry, type SyncQueueStore } from "../src/sync/outbox.js";

class MemoryStore implements SyncQueueStore {
  entries = new Map<string, SyncQueueEntry>();
  async all() { return [...this.entries.values()]; }
  async put(entry: SyncQueueEntry) { this.entries.set(entry.id, structuredClone(entry)); }
  async remove(id: string) { this.entries.delete(id); }
}
const uuid = (n: string) => `50000000-0000-4000-8000-${n.padStart(12, "0")}`;
function setup() {
  const store = new MemoryStore();
  let time = 1_000_000;
  let id = 0;
  const queue = new SyncOutbox(store, () => time, () => uuid(String(++id)));
  return { store, queue, advance: (ms: number) => { time += ms; } };
}
const input = (sequence = 1) => ({
  idempotencyKey: uuid(String(sequence)),
  aggregateType: "attendance.record",
  aggregateId: uuid("900"),
  sequence,
  baseVersion: sequence - 1,
  payload: { present: true, note: "local" },
});

test("outbox persists entries and makes identical enqueue idempotent", async () => {
  const f = setup();
  const first = await f.queue.enqueue(input());
  const duplicate = await f.queue.enqueue(input());
  assert.equal(first.id, duplicate.id);
  assert.equal(await f.queue.pendingCount(), 1);
});

test("idempotency key cannot be reused with different payload", async () => {
  const f = setup();
  await f.queue.enqueue(input());
  await assert.rejects(() => f.queue.enqueue({ ...input(), payload: { present: false } }), /Idempotency key/);
});

test("flush preserves aggregate order and removes accepted operations", async () => {
  const f = setup();
  await f.queue.enqueue(input(1));
  await f.queue.enqueue({ ...input(2), idempotencyKey: uuid("2") });
  const sent: number[] = [];
  const result = await f.queue.flush(async (entry) => {
    sent.push(entry.sequence);
    return { status: "accepted", serverVersion: entry.sequence };
  });
  assert.deepEqual(sent, [1]);
  assert.equal(result.accepted, 1);
  assert.equal(await f.queue.pendingCount(), 1);
});

test("conflicts are blocked and never automatically replayed", async () => {
  const f = setup();
  await f.queue.enqueue(input());
  const conflict = await f.queue.flush(async () => ({ status: "conflict", code: "VERSION_CONFLICT" }));
  assert.equal(conflict.blocked, 1);
  const replay = await f.queue.flush(async () => { throw new Error("must not send"); });
  assert.equal(replay.accepted + replay.blocked + replay.retried, 0);
  assert.equal(await f.queue.pendingCount(), 0);
});

test("transient failure schedules bounded retry", async () => {
  const f = setup();
  await f.queue.enqueue(input());
  const failed = await f.queue.flush(async () => ({ status: "retry", code: "TEMPORARY" }));
  assert.equal(failed.retried, 1);
  const tooEarly = await f.queue.flush(async () => ({ status: "accepted", serverVersion: 1 }));
  assert.equal(tooEarly.accepted, 0);
  f.advance(1_000);
  const resumed = await f.queue.flush(async () => ({ status: "accepted", serverVersion: 1 }));
  assert.equal(resumed.accepted, 1);
});

test("payload size and aggregate sequence are validated", async () => {
  const f = setup();
  await assert.rejects(() => f.queue.enqueue({ ...input(), payload: { value: "x".repeat(70_000) } }), /Invalid or oversized/);
  await f.queue.enqueue(input());
  await assert.rejects(() => f.queue.enqueue({ ...input(), idempotencyKey: uuid("2") }), /sequence already queued/);
});

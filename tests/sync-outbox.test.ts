import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { SYNC_DATABASE_VERSION, SYNC_OBJECT_STORE_NAMES } from "../src/sync/database.js";
import { test } from "node:test";
import { webcrypto } from "node:crypto";
import { SyncPayloadCipher, isEncryptedSyncPayload } from "../src/sync/crypto.js";
import { SyncOutbox, IndexedDbSyncQueueStore, type SyncQueueEntry, type SyncQueueStore } from "../src/sync/outbox.js";
import { IndexedDbSyncClientStore } from "../src/sync/client.js";

class MemoryStore implements SyncQueueStore {
  entries = new Map<string, SyncQueueEntry>();
  async all() { return [...this.entries.values()]; }
  async put(entry: SyncQueueEntry) { this.entries.set(entry.id, structuredClone(entry)); }
  async insert(entry: SyncQueueEntry) {
    if ([...this.entries.values()].some(e => e.idempotencyKey === entry.idempotencyKey ||
      (e.aggregateType === entry.aggregateType && e.aggregateId === entry.aggregateId && e.sequence === entry.sequence))) {
      throw new Error("Unique sync operation constraint.");
    }
    this.entries.set(entry.id, structuredClone(entry));
  }
  async claimDue(now: number, leaseMs: number, batchSize: number) {
    const entries = [...this.entries.values()].sort((a,b) =>
      (a.aggregateType + ":" + a.aggregateId).localeCompare(b.aggregateType + ":" + b.aggregateId) ||
      a.sequence - b.sequence || a.createdAt - b.createdAt);
    const first = new Set<string>(), claimed: SyncQueueEntry[] = [];
    for (const entry of entries) {
      const key = entry.aggregateType + ":" + entry.aggregateId;
      if (first.has(key)) continue;
      first.add(key);
      if (entry.state === "BLOCKED" || entry.nextAttemptAt > now ||
          (entry.state === "IN_FLIGHT" && (entry.leaseUntil ?? 0) > now)) continue;
      const leased = { ...entry, state: "IN_FLIGHT" as const, leaseUntil: now + leaseMs };
      this.entries.set(entry.id, structuredClone(leased));
      claimed.push(leased);
      if (claimed.length >= batchSize) break;
    }
    return claimed;
  }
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
  operationKind: sequence === 1 ? "CREATE" as const : "UPDATE" as const,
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

test("flush preserves aggregate sequence even when entries were created out of order", async () => {
  const f = setup();
  await f.queue.enqueue({ ...input(2), idempotencyKey: uuid("2") });
  await f.queue.enqueue(input(1));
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


test("encrypted outbox persists ciphertext and sends plaintext only to the transport", async () => {
  const f = setup();
  const cryptoProvider = webcrypto as unknown as Crypto;
  let key: CryptoKey | undefined;
  const keyStore = {
    async getOrCreate() {
      key ??= await cryptoProvider.subtle.generateKey(
        { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
      );
      return key;
    },
    async destroy() { key = undefined; },
  };
  const cipher = new SyncPayloadCipher(keyStore, cryptoProvider);
  const encryptedQueue = new SyncOutbox(f.store, () => 1_000_000, () => uuid("77"), cipher);
  const sensitivePayload = { note: "confidential student attendance detail", present: true };
  const encryptedInput = { ...input(), payload: sensitivePayload };
  const queued = await encryptedQueue.enqueue(encryptedInput);
  assert.equal(isEncryptedSyncPayload(queued.payload), true);
  assert.equal(JSON.stringify(queued.payload).includes("confidential student attendance detail"), false);

  const duplicate = await encryptedQueue.enqueue(encryptedInput);
  assert.equal(duplicate.id, queued.id);

  let sentPayload: Record<string, unknown> | undefined;
  const result = await encryptedQueue.flush(async (entry) => {
    sentPayload = entry.payload;
    return { status: "accepted", serverVersion: 1 };
  });
  assert.equal(result.accepted, 1);
  assert.deepEqual(sentPayload, sensitivePayload);
});

test("sync client and outbox share the current IndexedDB schema version", () => {
  assert.equal(SYNC_DATABASE_VERSION, 12);
  assert.deepEqual(SYNC_OBJECT_STORE_NAMES, [
    "outbox", "students", "campuses", "academic-years", "school-catalog", "enrollments",
    "attendance-sheets", "assessments", "report-cards", "report-card-staging", "sync-meta",
  ]);
});


test("client and outbox open the shared IndexedDB schema in either order", async () => {
  const factory = globalThis.indexedDB;
  assert.ok(factory, "Node runtime must expose the IndexedDB implementation");

  const expectedStores = [...SYNC_OBJECT_STORE_NAMES];
  const scenarios = [
    { name: "outbox-first", open: async (databaseName: string) => {
      const outbox = new IndexedDbSyncQueueStore(factory, databaseName);
      await outbox.all();
      const client = new IndexedDbSyncClientStore(factory, webcrypto as unknown as Crypto, databaseName);
      await client.state();
      return { client, outbox };
    } },
    { name: "client-first", open: async (databaseName: string) => {
      const client = new IndexedDbSyncClientStore(factory, webcrypto as unknown as Crypto, databaseName);
      await client.state();
      const outbox = new IndexedDbSyncQueueStore(factory, databaseName);
      await outbox.all();
      return { client, outbox };
    } },
  ];

  for (const scenario of scenarios) {
    const databaseName = `klarysmart-sync-schema-${scenario.name}-${webcrypto.randomUUID()}`;
    const stores = await scenario.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(databaseName, SYNC_DATABASE_VERSION);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Unable to inspect IndexedDB schema."));
      request.onblocked = () => reject(new Error("IndexedDB schema inspection was blocked."));
    });

    try {
      assert.deepEqual([...database.objectStoreNames].sort(), [...expectedStores].sort(), scenario.name);
      const transaction = database.transaction("outbox", "readonly");
      const outboxStore = transaction.objectStore("outbox");
      assert.equal(outboxStore.indexNames.contains("idempotencyKey"), true, scenario.name);
      assert.equal(outboxStore.indexNames.contains("aggregateSequence"), true, scenario.name);
    } finally {
      database.close();
      const clientConnection = (stores.client as unknown as { db?: Promise<IDBDatabase> }).db;
      const outboxConnection = (stores.outbox as unknown as { database?: Promise<IDBDatabase> }).database;
      await Promise.all([
        clientConnection?.then((connection) => connection.close()),
        outboxConnection?.then((connection) => connection.close()),
      ]);
    }
  }
});

test("encrypted outbox survives a database connection restart and reclaims an expired lease", async () => {
  const factory = globalThis.indexedDB;
  assert.ok(factory, "Node runtime must expose the IndexedDB implementation");
  const databaseName = `klarysmart-outbox-restart-${webcrypto.randomUUID()}`;
  const cryptoProvider = webcrypto as unknown as Crypto;
  let key: CryptoKey | undefined;
  const keyStore = {
    async getOrCreate() {
      key ??= await cryptoProvider.subtle.generateKey(
        { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
      );
      return key;
    },
    async destroy() { key = undefined; },
  };
  const cipher = new SyncPayloadCipher(keyStore, cryptoProvider);
  const firstStore = new IndexedDbSyncQueueStore(factory, databaseName);
  const firstQueue = new SyncOutbox(firstStore, () => 1_000, () => uuid("901"), cipher);
  const original = { ...input(), payload: { present: true, note: "survives restart" } };
  const queued = await firstQueue.enqueue(original);

  const claimedBeforeRestart = await firstStore.claimDue(1_000, 5_000, 10);
  assert.equal(claimedBeforeRestart.length, 1);
  assert.equal(claimedBeforeRestart[0].id, queued.id);

  const firstConnection = (firstStore as unknown as { database?: Promise<IDBDatabase> }).database;
  await firstConnection?.then((database) => database.close());

  const reopenedStore = new IndexedDbSyncQueueStore(factory, databaseName);
  const reopenedQueue = new SyncOutbox(reopenedStore, () => 6_000, () => uuid("902"), cipher);
  let delivered: Record<string, unknown> | undefined;
  const result = await reopenedQueue.flush(async (entry) => {
    delivered = entry.payload;
    return { status: "accepted", serverVersion: 1 };
  });

  assert.equal(result.accepted, 1, "an expired in-flight lease must be reclaimed after restart");
  assert.deepEqual(delivered, original.payload, "the persisted ciphertext must decrypt after reopening");
  assert.equal(await reopenedQueue.pendingCount(), 0);

  const reopenedConnection = (reopenedStore as unknown as { database?: Promise<IDBDatabase> }).database;
  await reopenedConnection?.then((database) => database.close());
  await new Promise<void>((resolve, reject) => {
    const request = factory.deleteDatabase(databaseName);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("Unable to delete test database."));
    request.onblocked = () => reject(new Error("Test database deletion was blocked."));
  });
});


test("ambiguous network failure replays the identical idempotent operation without duplicating server work", async () => {
  const f = setup();
  const original = { ...input(), payload: { present: true, note: "retry after lost response" } };
  await f.queue.enqueue(original);
  const processed = new Set<string>();
  const deliveries: Array<{ key: string; payload: Record<string, unknown> }> = [];

  const lostResponse = await f.queue.flush(async (entry) => {
    deliveries.push({ key: entry.idempotencyKey, payload: structuredClone(entry.payload) });
    processed.add(entry.idempotencyKey);
    throw new Error("The server committed, but the response was lost.");
  });
  assert.equal(lostResponse.retried, 1);
  assert.equal(processed.size, 1);

  f.advance(1_000);
  const replay = await f.queue.flush(async (entry) => {
    deliveries.push({ key: entry.idempotencyKey, payload: structuredClone(entry.payload) });
    const wasAlreadyProcessed = processed.has(entry.idempotencyKey);
    processed.add(entry.idempotencyKey);
    assert.equal(wasAlreadyProcessed, true, "the retry must carry the original idempotency key");
    return { status: "accepted", serverVersion: entry.sequence };
  });

  assert.equal(replay.accepted, 1);
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0]?.key, deliveries[1]?.key);
  assert.deepEqual(deliveries[1]?.payload, deliveries[0]?.payload);
  assert.equal(processed.size, 1, "the simulated server must process the logical operation only once");
  assert.equal(await f.queue.pendingCount(), 0);
});

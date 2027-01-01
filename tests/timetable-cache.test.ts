import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { test } from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { TimetableSnapshotCache, type LocalTimetableSlot } from "../src/sync/timetable-cache.js";

const slot: LocalTimetableSlot = {
  id: "71000000-0000-4000-8000-000000000001",
  syncVersion: 1,
  academicYearId: "71000000-0000-4000-8000-000000000002",
  schoolClassId: "71000000-0000-4000-8000-000000000003",
  subjectId: "71000000-0000-4000-8000-000000000004",
  teacherId: "71000000-0000-4000-8000-000000000005",
  classroomId: "71000000-0000-4000-8000-000000000006",
  className: "6e AF",
  subjectName: "Mathématiques",
  teacherName: "Marie Jean",
  roomName: "Salle A",
  weekday: 1,
  startsAt: "08:00",
  endsAt: "09:00",
};
const cryptoProvider = webcrypto as unknown as Crypto;
const scope = ["72000000-0000-4000-8000-000000000001", "72000000-0000-4000-8000-000000000002"];

test("timetable snapshot is encrypted at rest and survives cache reopening", async () => {
  const factory = new IDBFactory();
  const first = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await first.replace([slot]);
  await first.close();
  const rawDb = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open("klarysmart-timetable-" + scope.join("-"), 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const stored = await new Promise<Array<{ payload: { ciphertext: string } }>>((resolve, reject) => {
    const request = rawDb.transaction("slots", "readonly").objectStore("slots").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  rawDb.close();
  assert.equal(stored.length, 1);
  assert.equal(JSON.stringify(stored).includes("Marie Jean"), false);
  assert.equal(typeof stored[0]?.payload.ciphertext, "string");

  const second = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  assert.deepEqual(await second.read(), [slot]);
  await second.close();
});

test("invalid timetable snapshot never overwrites the last valid cache", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  await assert.rejects(() => cache.replace([{ ...slot, weekday: 9 }]));
  assert.deepEqual(await cache.read(), [slot]);
  await cache.close();
});

test("timetable caches are isolated by organization and membership", async () => {
  const factory = new IDBFactory();
  const first = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  const second = new TimetableSnapshotCache(scope[0], "72000000-0000-4000-8000-000000000003", factory, cryptoProvider);
  await first.replace([slot]);
  await assert.rejects(() => second.read(), /TIMETABLE_SNAPSHOT_REQUIRED/);
  await first.close();
  await second.close();
});

test("purging the timetable cache removes local schedule data", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  await cache.purge();
  await assert.rejects(() => cache.read(), /TIMETABLE_SNAPSHOT_REQUIRED/);
  await cache.close();
});

test("server snapshots preserve a newer locally queued timetable edit", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  const pending = { ...slot, startsAt: "09:00", endsAt: "10:00", syncVersion: 2, syncState: "PENDING" as const };
  await cache.upsert(pending);
  await cache.replace([{ ...slot, startsAt: "08:00", endsAt: "09:00", syncVersion: 1 }]);
  assert.deepEqual(await cache.read(), [pending]);
  const synced: LocalTimetableSlot = { ...pending };
  delete synced.syncState;
  await cache.replace([synced]);
  assert.deepEqual(await cache.read(), [synced]);
  await cache.close();
});


test("offline timetable creation is stored in the encrypted local snapshot", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  const created: LocalTimetableSlot = { ...slot, id: "71000000-0000-4000-8000-000000000007", syncVersion: 1, startsAt: "10:00", endsAt: "11:00", syncState: "PENDING" };
  await cache.replace([slot]);
  await cache.upsert(created);
  const rows = await cache.read();
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.id === created.id)?.syncState, "PENDING");
  await cache.close();
});

test("pending timetable deletion survives a non-authoritative refresh and is removed after server confirmation", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  const pendingDelete: LocalTimetableSlot = { ...slot, syncVersion: 2, syncState: "PENDING_DELETE" };
  await cache.upsert(pendingDelete);

  await cache.replace([slot]);
  assert.deepEqual(await cache.read(), [pendingDelete]);

  await cache.replace([], { resolvePendingDeletes: [slot.id] });
  assert.deepEqual(await cache.read(), []);
  await cache.close();
});

test("a rejected timetable deletion is restored from the authoritative server snapshot", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  await cache.upsert({ ...slot, syncVersion: 2, syncState: "PENDING_DELETE" });

  await cache.replace([{ ...slot, syncVersion: 1 }], { resolvePendingDeletes: [slot.id] });
  assert.deepEqual(await cache.read(), [{ ...slot, syncState: "CONFLICT" }]);
  await cache.replace([{ ...slot, syncVersion: 1 }]);
  assert.deepEqual(await cache.read(), [{ ...slot, syncState: "CONFLICT" }]);
  await cache.close();
});

test("resolving one timetable deletion does not discard another deletion awaiting retry", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  const other: LocalTimetableSlot = { ...slot, id: "71000000-0000-4000-8000-000000000008" };
  await cache.replace([slot, other]);
  const firstDelete = { ...slot, syncVersion: 2, syncState: "PENDING_DELETE" as const };
  const secondDelete = { ...other, syncVersion: 2, syncState: "PENDING_DELETE" as const };
  await cache.upsert(firstDelete);
  await cache.upsert(secondDelete);

  await cache.replace([other], { resolvePendingDeletes: [slot.id] });
  assert.deepEqual(await cache.read(), [{ ...other, syncVersion: 2, syncState: "PENDING_DELETE" }]);
  await cache.close();
});

test("a timetable conflict preserves the local version until an explicit choice", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  const local = { ...slot, startsAt: "09:00", endsAt: "10:00", syncVersion: 2, syncState: "CONFLICT" as const };
  await cache.upsert(local);
  await cache.replace([{ ...slot, syncVersion: 3 }]);
  assert.deepEqual(await cache.read(), [local]);
  await cache.replace([{ ...slot, syncVersion: 3 }], { resolveConflicts: [slot.id] });
  assert.deepEqual(await cache.read(), [{ ...slot, syncVersion: 3 }]);
  await cache.close();
});

test("a resolved server-side deletion removes the local conflicted row", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  await cache.upsert({ ...slot, syncVersion: 2, syncState: "CONFLICT" });
  await cache.replace([], { resolveConflicts: [slot.id] });
  assert.deepEqual(await cache.read(), []);
  await cache.close();
});

test("a rejected pending deletion can be marked as a resolvable conflict", async () => {
  const factory = new IDBFactory();
  const cache = new TimetableSnapshotCache(scope[0], scope[1], factory, cryptoProvider);
  await cache.replace([slot]);
  await cache.upsert({ ...slot, syncVersion: 2, syncState: "PENDING_DELETE" });
  await cache.setSyncState(slot.id, "CONFLICT");
  assert.deepEqual(await cache.read(), [{ ...slot, syncVersion: 2, syncState: "CONFLICT" }]);
  await cache.close();
});

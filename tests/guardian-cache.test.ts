import assert from "node:assert/strict";
import { webcrypto, randomUUID } from "node:crypto";
import { test } from "node:test";
import { LocalDataVault } from "../src/sync/local-vault.js";
import { GuardianSnapshotCache, type GuardianSnapshotPersistence, type StoredGuardianSnapshot } from "../src/sync/guardian-cache.js";
import type { DeviceKeyStore } from "../src/sync/crypto.js";

const cryptoProvider = webcrypto as unknown as Crypto;
class MemoryKeyStore implements DeviceKeyStore {
  private key?: CryptoKey;
  async getOrCreate() {
    this.key ??= await cryptoProvider.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    return this.key;
  }
  async destroy() { this.key = undefined; }
}
class MemoryPersistence implements GuardianSnapshotPersistence {
  rows: StoredGuardianSnapshot[] = [];
  revokedDeviceIds = new Set<string>();
  pendingSnapshots = new Map<string, string>();
  async replace(rows: StoredGuardianSnapshot[], deviceId: string) {
    if (this.revokedDeviceIds.has(deviceId.toLowerCase())) throw new Error("GUARDIAN_CACHE_REVOKED");
    this.rows = structuredClone(rows);
  }
  async read() { return structuredClone(this.rows); }
  async clear(deviceId: string) { await this.replace([], deviceId); }
  async isRevoked(deviceId: string) { return this.revokedDeviceIds.has(deviceId.toLowerCase()); }
  async markRevoked(deviceId: string) { this.rows = []; this.pendingSnapshots.delete(deviceId.toLowerCase()); this.revokedDeviceIds.add(deviceId.toLowerCase()); }
  async markNeedsSnapshot(deviceId: string) {
    if (await this.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    this.pendingSnapshots.set(deviceId.toLowerCase(), globalThis.crypto.randomUUID());
  }
  async needsSnapshot(deviceId: string) { return (await this.needsSnapshotToken(deviceId)) !== null; }
  async needsSnapshotToken(deviceId: string) { return this.pendingSnapshots.get(deviceId.toLowerCase()) ?? null; }
  async clearNeedsSnapshot(deviceId: string, expectedToken: string) {
    if (this.pendingSnapshots.get(deviceId.toLowerCase()) === expectedToken) this.pendingSnapshots.delete(deviceId.toLowerCase());
  }
}
const deviceId = "70000000-0000-4000-8000-000000000001";
const replacementDeviceId = "70000000-0000-4000-8000-000000000002";
const guardianId = "50000000-0000-4000-8000-000000000001";
const studentId = "20000000-0000-4000-8000-000000000001";
const snapshot = {
  guardians: [{ id: guardianId, syncVersion: 3, updatedAt: "2026-12-23T12:00:00.000Z" }],
  studentGuardians: [{ studentId, guardianId, syncVersion: 2, updatedAt: "2026-12-23T12:01:00.000Z" }],
};

test("guardian snapshot cache requires explicit vault unlock", async () => {
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), new MemoryPersistence());
  await assert.rejects(() => cache.replace(snapshot), /GUARDIAN_CACHE_DEVICE_REQUIRED/);
  await assert.rejects(() => cache.read(), /GUARDIAN_CACHE_DEVICE_REQUIRED/);
  await cache.unlock(deviceId);
  cache.lock();
  await assert.rejects(() => cache.replace(snapshot), /LOCAL_VAULT_LOCKED/);
  await assert.rejects(() => cache.read(), /LOCAL_VAULT_LOCKED/);
  await cache.unlock(deviceId);
  await assert.rejects(() => cache.read(), /GUARDIAN_SNAPSHOT_NOT_INITIALIZED/);
});

test("guardian cache reports snapshot readiness without decrypting or exposing references", async () => {
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), new MemoryPersistence());
  await cache.unlock(deviceId);
  assert.equal(await cache.hasSnapshot(), false);
  await cache.replace(snapshot);
  assert.equal(await cache.hasSnapshot(), true);
});

test("locked Guardian cache records a non-PII resnapshot requirement until a fresh snapshot is committed", async () => {
  const persistence = new MemoryPersistence();
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  cache.lock();

  await cache.markNeedsSnapshot(deviceId);
  assert.equal(await cache.needsSnapshot(deviceId), true);
  assert.deepEqual([...persistence.pendingSnapshots.keys()], [deviceId]);
  await cache.unlock(deviceId);
  assert.equal(await cache.needsSnapshot(deviceId), true);
  await assert.rejects(() => cache.replace({
    guardians: [],
    studentGuardians: [{ studentId, guardianId, syncVersion: 1, updatedAt: "2026-12-24T02:00:00.000Z" }],
  }), /GUARDIAN_SNAPSHOT_INVALID/);
  assert.equal(await cache.needsSnapshot(deviceId), true, "a failed snapshot must not clear the retry marker");

  const tokenBeforeRefresh = await cache.needsSnapshotToken(deviceId);
  await persistence.markNeedsSnapshot(deviceId); // Simulate a newer Pull during snapshot retrieval.
  await cache.replace({ guardians: [], studentGuardians: [] });
  await cache.clearNeedsSnapshot(deviceId, tokenBeforeRefresh!);
  assert.equal(await cache.needsSnapshot(deviceId), true, "a concurrent newer marker must survive an older snapshot");
  const latestToken = await cache.needsSnapshotToken(deviceId);
  await cache.clearNeedsSnapshot(deviceId, latestToken!);
  assert.equal(await cache.needsSnapshot(deviceId), false);
  assert.deepEqual(await cache.read(), { guardians: [], studentGuardians: [] });
});

test("guardian references are encrypted at rest and round-trip after unlock", async () => {
  const persistence = new MemoryPersistence();
  const vault = new LocalDataVault(new MemoryKeyStore(), cryptoProvider);
  const cache = new GuardianSnapshotCache(vault, persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  assert.equal(JSON.stringify(persistence.rows).includes(guardianId), false);
  assert.equal(JSON.stringify(persistence.rows).includes(studentId), false);
  assert.deepEqual(await cache.read(), snapshot);
  cache.lock();
  await assert.rejects(() => cache.read(), /LOCAL_VAULT_LOCKED/);
});

test("invalid or cross-snapshot relationship references do not replace the last complete cache", async () => {
  const persistence = new MemoryPersistence();
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  const before = await persistence.read();
  await assert.rejects(() => cache.replace({
    guardians: snapshot.guardians,
    studentGuardians: [{ ...snapshot.studentGuardians[0], guardianId: randomUUID() }],
  }), /GUARDIAN_SNAPSHOT_INVALID/);
  assert.deepEqual(await persistence.read(), before);
  assert.deepEqual(await cache.read(), snapshot);
});

test("empty authorized snapshot clears previously cached references", async () => {
  const persistence = new MemoryPersistence();
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  await cache.replace({ guardians: [], studentGuardians: [] });
  assert.deepEqual(await cache.read(), { guardians: [], studentGuardians: [] });
});


test("device revocation locks and purges the guardian cache permanently for this local scope", async () => {
  const persistence = new MemoryPersistence();
  const vault = new LocalDataVault(new MemoryKeyStore(), cryptoProvider);
  const cache = new GuardianSnapshotCache(vault, persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  assert.deepEqual(await cache.read(), snapshot);

  await cache.revoke(deviceId);
  assert.equal(cache.isUnlocked, false);
  assert.equal(persistence.rows.length, 0);
  assert.equal(await persistence.isRevoked(deviceId), true);
  await assert.rejects(() => cache.unlock(deviceId), /GUARDIAN_CACHE_REVOKED/);
  await assert.rejects(() => cache.read(), /GUARDIAN_CACHE_REVOKED/);
  await assert.rejects(() => cache.replace(snapshot), /GUARDIAN_CACHE_REVOKED/);
});


test("guardian relationship tombstones remove only the matching cached relationship", async () => {
  const persistence = new MemoryPersistence();
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  await cache.applyTombstones([{
    entityType: "student_guardian",
    entityId: studentId + ":" + guardianId,
    changeVersion: 3,
    data: { tombstone: { id: studentId + ":" + guardianId, version: 3, deletedAt: "2026-12-24T02:00:00.000Z" } },
  }]);
  assert.deepEqual(await cache.read(), { guardians: [], studentGuardians: [] });
});

test("malformed guardian tombstones are rejected without changing the cache", async () => {
  const persistence = new MemoryPersistence();
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  const before = await persistence.read();
  await assert.rejects(() => cache.applyTombstones([{
    entityType: "student_guardian",
    entityId: "not-a-link",
    changeVersion: 3,
    data: { tombstone: { id: "not-a-link", version: 3, deletedAt: "bad-date" } },
  }]), /GUARDIAN_TOMBSTONE_INVALID/);
  assert.deepEqual(await persistence.read(), before);
});


test("revocation marker is device-scoped and does not block a newly registered device", async () => {
  const persistence = new MemoryPersistence();
  const cache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), persistence);
  await cache.unlock(deviceId);
  await cache.replace(snapshot);
  const revokedTabCache = new GuardianSnapshotCache(new LocalDataVault(new MemoryKeyStore(), cryptoProvider), persistence);
  await revokedTabCache.unlock(deviceId);
  await cache.revoke(deviceId);
  await assert.rejects(() => cache.unlock(deviceId), /GUARDIAN_CACHE_REVOKED/);
  await cache.unlock(replacementDeviceId);
  await assert.rejects(() => cache.read(), /GUARDIAN_SNAPSHOT_NOT_INITIALIZED/);
  await cache.replace({ guardians: [], studentGuardians: [] });
  assert.deepEqual(await cache.read(), { guardians: [], studentGuardians: [] });
  await assert.rejects(() => revokedTabCache.read(), /GUARDIAN_CACHE_REVOKED/);
  await assert.rejects(() => revokedTabCache.replace(snapshot), /GUARDIAN_CACHE_REVOKED/);
  await assert.rejects(() => revokedTabCache.unlock(deviceId.toUpperCase()), /GUARDIAN_CACHE_REVOKED/);
});

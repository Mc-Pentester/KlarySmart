import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { test } from "node:test";
import {
  SyncPayloadCipher,
  type DeviceKeyStore,
  type SyncEncryptionContext,
} from "../src/sync/crypto.js";
import { LocalDataVault } from "../src/sync/local-vault.js";

const cryptoProvider = webcrypto as unknown as Crypto;

class MemoryDeviceKeyStore implements DeviceKeyStore {
  private key?: CryptoKey;
  async getOrCreate() {
    this.key ??= await cryptoProvider.subtle.generateKey(
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
    );
    return this.key;
  }
  async destroy() { this.key = undefined; }
}

const context: SyncEncryptionContext = {
  idempotencyKey: "50000000-0000-4000-8000-000000000001",
  aggregateType: "attendance.record",
  aggregateId: "50000000-0000-4000-8000-000000000900",
  sequence: 3,
  baseVersion: 2,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("encrypts payloads and decrypts them with the same operation context", async () => {
  const cipher = new SyncPayloadCipher(new MemoryDeviceKeyStore(), cryptoProvider);
  const payload = { present: true, comment: "private student information" };
  const encrypted = await cipher.encrypt(payload, context);
  assert.equal(JSON.stringify(encrypted).includes("private student information"), false);
  assert.deepEqual(await cipher.decrypt(encrypted, context), payload);
});

test("authenticated additional data prevents moving ciphertext to another operation", async () => {
  const cipher = new SyncPayloadCipher(new MemoryDeviceKeyStore(), cryptoProvider);
  const encrypted = await cipher.encrypt({ present: true }, context);
  await assert.rejects(
    () => cipher.decrypt(encrypted, { ...context, sequence: 4 }),
    /authenticate or decrypt/,
  );
});

test("AES-GCM authentication rejects modified ciphertext", async () => {
  const cipher = new SyncPayloadCipher(new MemoryDeviceKeyStore(), cryptoProvider);
  const encrypted = await cipher.encrypt({ present: true }, context);
  const tampered = { ...encrypted, ciphertext: encrypted.ciphertext.slice(0, -4) + "AAAA" };
  await assert.rejects(() => cipher.decrypt(tampered, context), /authenticate or decrypt/);
});

test("rejects oversized, non-object and invalid-context payloads", async () => {
  const cipher = new SyncPayloadCipher(new MemoryDeviceKeyStore(), cryptoProvider);
  await assert.rejects(
    () => cipher.encrypt({ note: "x".repeat(70_000) }, context),
    /64 KiB/,
  );
  await assert.rejects(
    () => cipher.encrypt([] as unknown as Record<string, unknown>, context),
    /must be an object/,
  );
  await assert.rejects(
    () => cipher.encrypt({ present: true }, { ...context, sequence: 0 }),
    /Invalid sync encryption context/,
  );
});

test("destroying the device key makes previous ciphertext unrecoverable", async () => {
  const store = new MemoryDeviceKeyStore();
  const cipher = new SyncPayloadCipher(store, cryptoProvider);
  const encrypted = await cipher.encrypt({ present: true }, context);
  await store.destroy();
  await assert.rejects(() => cipher.decrypt(encrypted, context), /authenticate or decrypt/);
});

test("local vault requires an explicit unlock and locks immediately on request", async () => {
  const vault = new LocalDataVault(new MemoryDeviceKeyStore(), cryptoProvider);
  await assert.rejects(() => vault.encrypt({ note: "private" }, context), /LOCAL_VAULT_LOCKED/);
  await vault.unlock();
  assert.equal(vault.isUnlocked, true);
  const encrypted = await vault.encrypt({ note: "private" }, context);
  vault.lock();
  assert.equal(vault.isUnlocked, false);
  await assert.rejects(() => vault.decrypt(encrypted, context), /LOCAL_VAULT_LOCKED/);
});

test("local vault expires an idle session before allowing another operation", async () => {
  let now = 10_000;
  const vault = new LocalDataVault(new MemoryDeviceKeyStore(), cryptoProvider, {
    idleTimeoutMs: 2_000,
    now: () => now,
  });
  await vault.unlock();
  assert.equal(vault.isUnlocked, true);
  now += 2_000;
  assert.equal(vault.isUnlocked, false);
  await assert.rejects(() => vault.encrypt({ note: "private" }, context), /LOCAL_VAULT_LOCKED/);
});

test("purging the local vault destroys the persisted device key", async () => {
  const store = new MemoryDeviceKeyStore();
  const vault = new LocalDataVault(store, cryptoProvider);
  await vault.unlock();
  const encrypted = await vault.encrypt({ note: "private" }, context);
  await vault.purgeDeviceKey();
  assert.equal(vault.isUnlocked, false);
  await vault.unlock();
  await assert.rejects(() => vault.decrypt(encrypted, context), /authenticate or decrypt/);
});

test("locking while device-key loading is pending prevents a late unlock", async () => {
  const pending = deferred<CryptoKey>();
  const store: DeviceKeyStore = {
    getOrCreate: () => pending.promise,
    destroy: async () => undefined,
  };
  const vault = new LocalDataVault(store, cryptoProvider);
  const unlocking = vault.unlock();
  const rejectedUnlock = assert.rejects(unlocking, /LOCAL_VAULT_LOCKED/);
  vault.lock();
  pending.resolve(await cryptoProvider.subtle.generateKey(
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  ));
  await rejectedUnlock;
  assert.equal(vault.isUnlocked, false);
});

test("unlock requested during a key purge cannot outlive the purge", async () => {
  const destroyStarted = deferred<void>();
  const finishDestroy = deferred<void>();
  const store = new MemoryDeviceKeyStore();
  const delayedStore: DeviceKeyStore = {
    getOrCreate: () => store.getOrCreate(),
    destroy: async () => {
      destroyStarted.resolve();
      await finishDestroy.promise;
      await store.destroy();
    },
  };
  const vault = new LocalDataVault(delayedStore, cryptoProvider);
  await vault.unlock();
  const purging = vault.purgeDeviceKey();
  await destroyStarted.promise;
  const unlocking = vault.unlock();
  finishDestroy.resolve();
  await purging;
  await assert.rejects(unlocking, /LOCAL_VAULT_LOCKED/);
  assert.equal(vault.isUnlocked, false);
});

import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { test } from "node:test";
import {
  SyncPayloadCipher,
  type DeviceKeyStore,
  type SyncEncryptionContext,
} from "../src/sync/crypto.js";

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

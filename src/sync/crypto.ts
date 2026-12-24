const KEY_DB_NAME = "klarysmart-sync-keys";
const KEY_DB_VERSION = 1;
const KEY_STORE_NAME = "device-keys";
const DEVICE_KEY_ID = "current";
const MAX_PLAINTEXT_BYTES = 64 * 1024;
const IV_BYTES = 12;

export interface SyncEncryptionContext {
  idempotencyKey: string;
  aggregateType: string;
  aggregateId: string;
  sequence: number;
  baseVersion: number;
}

export interface EncryptedSyncPayload {
  version: 1;
  algorithm: "AES-GCM-256";
  iv: string;
  ciphertext: string;
}

export function isEncryptedSyncPayload(value: unknown): value is EncryptedSyncPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const envelope = value as Partial<EncryptedSyncPayload>;
  return envelope.version === 1 && envelope.algorithm === "AES-GCM-256" &&
    typeof envelope.iv === "string" && typeof envelope.ciphertext === "string";
}

export interface DeviceKeyStore {
  getOrCreate(): Promise<CryptoKey>;
  destroy(): Promise<void>;
}

interface StoredDeviceKey {
  id: string;
  key: CryptoKey;
  createdAt: number;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error("Invalid encrypted payload encoding.");
  }
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function validateContext(context: SyncEncryptionContext): void {
  if (!context || !/^[0-9a-f-]{36}$/i.test(context.idempotencyKey) ||
      !/^[a-z][a-z0-9_.-]{1,63}$/.test(context.aggregateType) ||
      !/^[0-9a-f-]{36}$/i.test(context.aggregateId) ||
      !Number.isSafeInteger(context.sequence) || context.sequence < 1 ||
      !Number.isSafeInteger(context.baseVersion) || context.baseVersion < 0) {
    throw new Error("Invalid sync encryption context.");
  }
}

function additionalData(context: SyncEncryptionContext): Uint8Array {
  validateContext(context);
  return new TextEncoder().encode(JSON.stringify([
    context.idempotencyKey,
    context.aggregateType,
    context.aggregateId,
    context.sequence,
    context.baseVersion,
  ]));
}

function validDeviceKey(key: CryptoKey): boolean {
  return key.type === "secret" && key.extractable === false &&
    key.algorithm.name === "AES-GCM" &&
    (key.algorithm as AesKeyAlgorithm).length === 256 &&
    key.usages.includes("encrypt") && key.usages.includes("decrypt");
}

export class IndexedDbDeviceKeyStore implements DeviceKeyStore {
  private database?: Promise<IDBDatabase>;

  constructor(
    private readonly factory: IDBFactory = indexedDB,
    private readonly cryptoProvider: Crypto = globalThis.crypto,
    private readonly now: () => number = Date.now,
    private readonly databaseName: string = KEY_DB_NAME,
  ) {}

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, KEY_DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(KEY_STORE_NAME)) {
          request.result.createObjectStore(KEY_STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Unable to open device key store."));
      request.onblocked = () => reject(new Error("Device key store upgrade is blocked."));
    });
    return this.database;
  }

  private async read(): Promise<StoredDeviceKey | undefined> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction(KEY_STORE_NAME, "readonly")
        .objectStore(KEY_STORE_NAME).get(DEVICE_KEY_ID);
      request.onsuccess = () => resolve(request.result as StoredDeviceKey | undefined);
      request.onerror = () => reject(request.error ?? new Error("Unable to read device key."));
    });
  }

  async getOrCreate(): Promise<CryptoKey> {
    const existing = await this.read();
    if (existing) {
      if (!validDeviceKey(existing.key)) throw new Error("Stored device encryption key is invalid.");
      return existing.key;
    }

    const key = await this.cryptoProvider.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(KEY_STORE_NAME, "readwrite");
        tx.objectStore(KEY_STORE_NAME).add({
          id: DEVICE_KEY_ID,
          key,
          createdAt: this.now(),
        } satisfies StoredDeviceKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Unable to persist device key."));
        tx.onabort = () => reject(tx.error ?? new Error("Device key transaction aborted."));
      });
      return key;
    } catch (error) {
      // Another tab may have won the unique-key race. Reuse its key rather than
      // returning a key that will not be able to decrypt data after reload.
      const raced = await this.read();
      if (raced && validDeviceKey(raced.key)) return raced.key;
      throw error;
    }
  }

  /**
   * Close the IndexedDB connection owned by this key store.
   */
  async close(): Promise<void> {
    const database = this.database;
    this.database = undefined;
    if (!database) return;
    const db = await database.catch(() => undefined);
    db?.close();
  }

  async destroy(): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEY_STORE_NAME, "readwrite");
      tx.objectStore(KEY_STORE_NAME).delete(DEVICE_KEY_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Unable to destroy device key."));
      tx.onabort = () => reject(tx.error ?? new Error("Device key deletion aborted."));
    });
  }
}

export class SyncPayloadCipher {
  constructor(
    private readonly keyStore: DeviceKeyStore,
    private readonly cryptoProvider: Crypto = globalThis.crypto,
  ) {}

  async encrypt(
    payload: Record<string, unknown>,
    context: SyncEncryptionContext,
  ): Promise<EncryptedSyncPayload> {
    const aad = additionalData(context);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Sync payload must be an object.");
    }
    let serialized: string;
    try {
      serialized = JSON.stringify(payload);
    } catch {
      throw new Error("Sync payload must be JSON serializable.");
    }
    if (typeof serialized !== "string") throw new Error("Sync payload must be JSON serializable.");
    const plaintext = new TextEncoder().encode(serialized);
    if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) {
      throw new Error("Sync payload exceeds the 64 KiB encryption limit.");
    }

    const iv = this.cryptoProvider.getRandomValues(new Uint8Array(IV_BYTES));
    const key = await this.keyStore.getOrCreate();
    const ciphertext = await this.cryptoProvider.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad), tagLength: 128 },
      key,
      toArrayBuffer(plaintext),
    );
    return {
      version: 1,
      algorithm: "AES-GCM-256",
      iv: encodeBase64(iv),
      ciphertext: encodeBase64(new Uint8Array(ciphertext)),
    };
  }

  async decrypt(
    envelope: EncryptedSyncPayload,
    context: SyncEncryptionContext,
  ): Promise<Record<string, unknown>> {
    const aad = additionalData(context);
    if (!envelope || envelope.version !== 1 || envelope.algorithm !== "AES-GCM-256") {
      throw new Error("Unsupported encrypted sync payload.");
    }
    const iv = decodeBase64(envelope.iv);
    const ciphertext = decodeBase64(envelope.ciphertext);
    if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16 ||
        ciphertext.byteLength > MAX_PLAINTEXT_BYTES + 16) {
      throw new Error("Invalid encrypted sync payload size.");
    }

    try {
      const key = await this.keyStore.getOrCreate();
      const plaintext = await this.cryptoProvider.subtle.decrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad), tagLength: 128 },
        key,
        toArrayBuffer(ciphertext),
      );
      const decoded: unknown = JSON.parse(new TextDecoder().decode(plaintext));
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
        throw new Error("Decrypted sync payload is not an object.");
      }
      return decoded as Record<string, unknown>;
    } catch {
      throw new Error("Unable to authenticate or decrypt sync payload.");
    }
  }
}

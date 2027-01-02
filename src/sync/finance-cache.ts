import { IndexedDbDeviceKeyStore, SyncPayloadCipher, type EncryptedSyncPayload } from "./crypto.js";

const DATABASE_NAME = "klarysmart-finance-cache";
const DATABASE_VERSION = 1;
const STORE_NAME = "snapshots";
const MAX_SNAPSHOT_BYTES = 64 * 1024;

interface StoredSnapshot {
  scope: string;
  updatedAt: string;
  context: { idempotencyKey: string; aggregateType: string; aggregateId: string; sequence: number; baseVersion: number };
  payload: EncryptedSyncPayload;
}

export interface FinanceSnapshot<T extends Record<string, unknown> = Record<string, unknown>> {
  scope: string;
  updatedAt: string;
  data: T;
}

/** Encrypted, membership-scoped, read-only cache for the finance dashboard. */
export class IndexedDbFinanceSnapshotCache {
  private database?: Promise<IDBDatabase>;
  private readonly keys: IndexedDbDeviceKeyStore;
  private readonly cipher: SyncPayloadCipher;

  constructor(
    private readonly factory: IDBFactory = indexedDB,
    private readonly cryptoProvider: Crypto = globalThis.crypto,
    private readonly databaseName = DATABASE_NAME,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.keys = new IndexedDbDeviceKeyStore(factory, this.cryptoProvider, Date.now, databaseName + "-keys");
    this.cipher = new SyncPayloadCipher(this.keys, this.cryptoProvider);
  }

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME, { keyPath: "scope" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Unable to open finance cache."));
      request.onblocked = () => reject(new Error("Finance cache upgrade is blocked."));
    });
    return this.database;
  }

  private async context(scope: string) {
    if (typeof scope !== "string" || scope.length < 3 || scope.length > 160) {
      throw new Error("Invalid finance cache scope.");
    }
    const digest = new Uint8Array(await this.cryptoProvider.subtle.digest("SHA-256", new TextEncoder().encode(scope)));
    digest[6] = (digest[6] & 0x0f) | 0x40;
    digest[8] = (digest[8] & 0x3f) | 0x80;
    const hex = [...digest.slice(0, 16)].map((v) => v.toString(16).padStart(2, "0")).join("");
    const aggregateId = `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    return { idempotencyKey: aggregateId, aggregateType: "finance_snapshot", aggregateId, sequence: 1, baseVersion: 0 };
  }

  async save<T extends Record<string, unknown>>(scope: string, data: T): Promise<FinanceSnapshot<T>> {
    const serialized = JSON.stringify(data);
    if (new TextEncoder().encode(serialized).byteLength > MAX_SNAPSHOT_BYTES) {
      throw new Error("Finance snapshot exceeds the 64 KiB local limit.");
    }
    const context = await this.context(scope);
    const payload = await this.cipher.encrypt(data, context);
    const updatedAt = this.now().toISOString();
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ scope, updatedAt, context, payload } satisfies StoredSnapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Unable to save finance snapshot."));
      tx.onabort = () => reject(tx.error ?? new Error("Finance snapshot transaction aborted."));
    });
    return { scope, updatedAt, data };
  }

  async read<T extends Record<string, unknown>>(scope: string): Promise<FinanceSnapshot<T> | null> {
    const db = await this.open();
    const stored = await new Promise<StoredSnapshot | undefined>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(scope);
      request.onsuccess = () => resolve(request.result as StoredSnapshot | undefined);
      request.onerror = () => reject(request.error ?? new Error("Unable to read finance snapshot."));
    });
    if (!stored) return null;
    const expected = await this.context(scope);
    if (JSON.stringify(stored.context) !== JSON.stringify(expected)) {
      throw new Error("Finance snapshot context is invalid.");
    }
    const data = await this.cipher.decrypt(stored.payload, stored.context) as T;
    return { scope, updatedAt: stored.updatedAt, data };
  }

  async close(): Promise<void> {
    const database = this.database;
    this.database = undefined;
    if (database) (await database.catch(() => undefined))?.close();
    await this.keys.close();
  }
}

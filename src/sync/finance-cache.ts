import { IndexedDbDeviceKeyStore, type EncryptedSyncPayload, type SyncEncryptionContext } from "./crypto.js";
import { LocalDataVault } from "./local-vault.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
const STORE = "finance-snapshot";
const META = "finance-meta";
const CONTEXT: SyncEncryptionContext = {
  idempotencyKey: "73000000-0000-4000-8000-000000000001",
  aggregateType: "finance.snapshot",
  aggregateId: "73000000-0000-4000-8000-000000000002",
  sequence: 1,
  baseVersion: 0,
};

export interface FinanceOfflineSnapshot {
  savedAt: string;
  data: Record<string, unknown>;
  report?: Record<string, unknown> | null;
}
interface StoredFinanceSnapshot {
  id: "current";
  context: SyncEncryptionContext;
  payload: EncryptedSyncPayload;
  savedAt: string;
}

function validateFinanceData(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  const arrays = ["accounts", "fees", "invoices", "openInvoices", "payments", "expenses"];
  if (arrays.some(key => !Array.isArray(data[key]) || (data[key] as unknown[]).length > 10000)) return false;
  if (!data.pagination || typeof data.pagination !== "object" || Array.isArray(data.pagination) ||
      !data.totals || typeof data.totals !== "object" || Array.isArray(data.totals)) return false;
  return true;
}

/** Tenant- and membership-scoped encrypted read-only cache for the finance dashboard. */
export class FinanceSnapshotCache {
  private database?: Promise<IDBDatabase>;
  private readonly databaseName: string;
  private readonly keyStore: IndexedDbDeviceKeyStore;
  private readonly vault: LocalDataVault;

  constructor(
    organizationId: string,
    membershipId: string,
    private readonly factory: IDBFactory = indexedDB,
    cryptoProvider: Crypto = globalThis.crypto,
  ) {
    if (!UUID.test(organizationId) || !UUID.test(membershipId)) throw new Error("FINANCE_CACHE_SCOPE_INVALID");
    const scope = [organizationId, membershipId].map(value => value.toLowerCase()).join("-");
    this.databaseName = "klarysmart-finance-" + scope;
    this.keyStore = new IndexedDbDeviceKeyStore(factory, cryptoProvider, Date.now, this.databaseName + "-keys");
    this.vault = new LocalDataVault(this.keyStore, cryptoProvider);
  }

  get isUnlocked(): boolean { return this.vault.isUnlocked; }

  async unlock(): Promise<void> { await this.vault.unlock(); }
  lock(): void { this.vault.lock(); }

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
        if (!request.result.objectStoreNames.contains(META)) request.result.createObjectStore(META, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("FINANCE_CACHE_UNAVAILABLE"));
      request.onblocked = () => reject(new Error("FINANCE_CACHE_UPGRADE_BLOCKED"));
    });
    return this.database;
  }

  async replace(data: unknown, report: Record<string, unknown> | null = null): Promise<FinanceOfflineSnapshot> {
    if (!this.vault.isUnlocked) throw new Error("LOCAL_VAULT_LOCKED");
    if (!validateFinanceData(data)) throw new Error("FINANCE_SNAPSHOT_INVALID");
    const savedAt = new Date().toISOString();
    const snapshot: FinanceOfflineSnapshot = { savedAt, data, report };
    const serialized = JSON.stringify(snapshot);
    if (new TextEncoder().encode(serialized).byteLength > MAX_SNAPSHOT_BYTES) throw new Error("FINANCE_SNAPSHOT_TOO_LARGE");
    const context = { ...CONTEXT };
    const payload = await this.vault.encrypt(snapshot as unknown as Record<string, unknown>, context);
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, META], "readwrite");
      tx.objectStore(STORE).put({ id: "current", context, payload, savedAt } satisfies StoredFinanceSnapshot);
      tx.objectStore(META).put({ id: "snapshot", initialized: true, savedAt });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("FINANCE_CACHE_WRITE_FAILED"));
      tx.onabort = () => reject(tx.error ?? new Error("FINANCE_CACHE_WRITE_ABORTED"));
    });
    return snapshot;
  }

  async read(): Promise<FinanceOfflineSnapshot> {
    if (!this.vault.isUnlocked) throw new Error("LOCAL_VAULT_LOCKED");
    const db = await this.open();
    const row = await new Promise<StoredFinanceSnapshot | undefined>((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get("current");
      request.onsuccess = () => resolve(request.result as StoredFinanceSnapshot | undefined);
      request.onerror = () => reject(request.error ?? new Error("FINANCE_CACHE_READ_FAILED"));
    });
    if (!row) throw new Error("FINANCE_SNAPSHOT_REQUIRED");
    const decoded = await this.vault.decrypt(row.payload, row.context);
    if (typeof decoded.savedAt !== "string" || Number.isNaN(Date.parse(decoded.savedAt)) || !validateFinanceData(decoded.data)) {
      throw new Error("FINANCE_SNAPSHOT_CORRUPT");
    }
    return decoded as unknown as FinanceOfflineSnapshot;
  }

  async hasSnapshot(): Promise<boolean> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get("current");
      request.onsuccess = () => resolve(!!request.result);
      request.onerror = () => reject(request.error ?? new Error("FINANCE_CACHE_READ_FAILED"));
    });
  }

  async purge(): Promise<void> {
    this.vault.lock();
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, META], "readwrite");
      tx.objectStore(STORE).clear();
      tx.objectStore(META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("FINANCE_CACHE_PURGE_FAILED"));
      tx.onabort = () => reject(tx.error ?? new Error("FINANCE_CACHE_PURGE_ABORTED"));
    });
    await this.keyStore.destroy();
  }

  async close(): Promise<void> {
    this.vault.lock();
    const pending = this.database;
    this.database = undefined;
    if (pending) (await pending.catch(() => undefined))?.close();
    await this.keyStore.close();
  }
}

export function createFinanceSnapshotCache(
  organizationId: string,
  membershipId: string,
  factory: IDBFactory = indexedDB,
  cryptoProvider: Crypto = globalThis.crypto,
): FinanceSnapshotCache {
  return new FinanceSnapshotCache(organizationId, membershipId, factory, cryptoProvider);
}

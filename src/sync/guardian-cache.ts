import { IndexedDbDeviceKeyStore, type EncryptedSyncPayload, type SyncEncryptionContext } from "./crypto.js";
import { LocalDataVault } from "./local-vault.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface GuardianReference { id: string; syncVersion: number; updatedAt: string; }
export interface StudentGuardianReference { studentId: string; guardianId: string; syncVersion: number; updatedAt: string; }
export interface GuardianSnapshot {
  guardians: GuardianReference[];
  studentGuardians: StudentGuardianReference[];
}
export interface GuardianSyncChange {
  entityType: string;
  entityId: string;
  changeVersion: number;
  data?: { tombstone?: { id: string; version: number; deletedAt: string } };
}
export interface StoredGuardianSnapshot { id: string; context: SyncEncryptionContext; payload: EncryptedSyncPayload; }
export interface GuardianSnapshotPersistence {
  replace(rows: StoredGuardianSnapshot[], deviceId: string): Promise<void>;
  read(): Promise<StoredGuardianSnapshot[]>;
  clear(deviceId: string): Promise<void>;
  isRevoked(deviceId: string): Promise<boolean>;
  markRevoked(deviceId: string): Promise<void>;
  markNeedsSnapshot(deviceId: string): Promise<void>;
  needsSnapshot(deviceId: string): Promise<boolean>;
  needsSnapshotToken(deviceId: string): Promise<string | null>;
  clearNeedsSnapshot(deviceId: string, expectedToken: string): Promise<void>;
}

function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && !Number.isNaN(Date.parse(value));
}
function validateSnapshot(value: unknown): GuardianSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GUARDIAN_SNAPSHOT_INVALID");
  const snapshot = value as Record<string, unknown>;
  if (!Array.isArray(snapshot.guardians) || !Array.isArray(snapshot.studentGuardians) ||
      snapshot.guardians.length > 5000 || snapshot.studentGuardians.length > 5000 ||
      snapshot.guardiansReadable !== undefined && snapshot.guardiansReadable !== true) {
    throw new Error("GUARDIAN_SNAPSHOT_INVALID");
  }
  const guardians = snapshot.guardians as GuardianReference[];
  const links = snapshot.studentGuardians as StudentGuardianReference[];
  const guardianIds = new Set<string>();
  for (const row of guardians) {
    if (!row || !UUID.test(row.id) || !Number.isSafeInteger(row.syncVersion) || row.syncVersion < 1 ||
        !validTimestamp(row.updatedAt) || guardianIds.has(row.id)) throw new Error("GUARDIAN_SNAPSHOT_INVALID");
    guardianIds.add(row.id);
  }
  const linkIds = new Set<string>();
  for (const row of links) {
    const key = row && typeof row.studentId === "string" && typeof row.guardianId === "string"
      ? row.studentId + ":" + row.guardianId : "";
    if (!row || !UUID.test(row.studentId) || !UUID.test(row.guardianId) || !guardianIds.has(row.guardianId) ||
        !Number.isSafeInteger(row.syncVersion) || row.syncVersion < 1 || !validTimestamp(row.updatedAt) ||
        linkIds.has(key)) throw new Error("GUARDIAN_SNAPSHOT_INVALID");
    linkIds.add(key);
  }
  return { guardians, studentGuardians: links };
}

export class IndexedDbGuardianSnapshotPersistence implements GuardianSnapshotPersistence {
  private db?: Promise<IDBDatabase>;
  constructor(private readonly factory: IDBFactory = indexedDB, private readonly name = "klarysmart-guardian-cache") {}
  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("guardians")) request.result.createObjectStore("guardians", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("GUARDIAN_CACHE_UNAVAILABLE"));
      request.onblocked = () => reject(new Error("GUARDIAN_CACHE_UPGRADE_BLOCKED"));
    });
    return this.db;
  }
  private revocationKey(deviceId: string): string { return "__revoked__:" + deviceId.toLowerCase(); }
  private snapshotRequiredKey(deviceId: string): string { return "__needs_snapshot__:" + deviceId.toLowerCase(); }
  private deleteSnapshotRows(store: IDBObjectStore, done: () => void): void {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { done(); return; }
      const key = String(cursor.primaryKey);
      if (!key.startsWith("__revoked__:") && !key.startsWith("__needs_snapshot__:")) cursor.delete();
      cursor.continue();
    };
  }
  async replace(rows: StoredGuardianSnapshot[], deviceId: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("guardians", "readwrite");
      const store = tx.objectStore("guardians");
      const revoked = store.get(this.revocationKey(deviceId));
      revoked.onsuccess = () => {
        if (revoked.result) { tx.abort(); return; }
        this.deleteSnapshotRows(store, () => { for (const row of rows) store.put(row); });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("GUARDIAN_CACHE_WRITE_FAILED"));
      tx.onabort = () => reject(tx.error ?? new Error(revoked.result ? "GUARDIAN_CACHE_REVOKED" : "GUARDIAN_CACHE_WRITE_ABORTED"));
    });
  }
  async read(): Promise<StoredGuardianSnapshot[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction("guardians", "readonly").objectStore("guardians").getAll();
      request.onsuccess = () => resolve((request.result as Array<StoredGuardianSnapshot & { id: string }>).filter(row => !row.id.startsWith("__revoked__:") && !row.id.startsWith("__needs_snapshot__:")));
      request.onerror = () => reject(request.error ?? new Error("GUARDIAN_CACHE_READ_FAILED"));
    });
  }
  async clear(deviceId: string): Promise<void> { await this.replace([], deviceId); }
  async isRevoked(deviceId: string): Promise<boolean> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction("guardians", "readonly").objectStore("guardians").get(this.revocationKey(deviceId));
      request.onsuccess = () => resolve(!!request.result);
      request.onerror = () => reject(request.error ?? new Error("GUARDIAN_CACHE_READ_FAILED"));
    });
  }
  async markRevoked(deviceId: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("guardians", "readwrite");
      const store = tx.objectStore("guardians");
      this.deleteSnapshotRows(store, () => {
        store.delete(this.snapshotRequiredKey(deviceId));
        store.put({ id: this.revocationKey(deviceId), deviceId, revoked: true });
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("GUARDIAN_CACHE_PURGE_FAILED"));
      tx.onabort = () => reject(tx.error ?? new Error("GUARDIAN_CACHE_PURGE_ABORTED"));
    });
  }
  async markNeedsSnapshot(deviceId: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("guardians", "readwrite");
      const store = tx.objectStore("guardians");
      const revoked = store.get(this.revocationKey(deviceId));
      revoked.onsuccess = () => {
        if (revoked.result) { tx.abort(); return; }
        store.put({ id: this.snapshotRequiredKey(deviceId), deviceId, required: true, token: globalThis.crypto.randomUUID() });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("GUARDIAN_CACHE_WRITE_FAILED"));
      tx.onabort = () => reject(tx.error ?? new Error(revoked.result ? "GUARDIAN_CACHE_REVOKED" : "GUARDIAN_CACHE_WRITE_ABORTED"));
    });
  }
  async needsSnapshot(deviceId: string): Promise<boolean> {
    return (await this.needsSnapshotToken(deviceId)) !== null;
  }
  async needsSnapshotToken(deviceId: string): Promise<string | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction("guardians", "readonly").objectStore("guardians").get(this.snapshotRequiredKey(deviceId));
      request.onsuccess = () => resolve(typeof request.result?.token === "string" ? request.result.token : null);
      request.onerror = () => reject(request.error ?? new Error("GUARDIAN_CACHE_READ_FAILED"));
    });
  }
  async clearNeedsSnapshot(deviceId: string, expectedToken: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("guardians", "readwrite");
      const store = tx.objectStore("guardians");
      const revoked = store.get(this.revocationKey(deviceId));
      const marker = store.get(this.snapshotRequiredKey(deviceId));
      marker.onsuccess = () => {
        if (!revoked.result && marker.result?.token === expectedToken) store.delete(this.snapshotRequiredKey(deviceId));
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("GUARDIAN_CACHE_WRITE_FAILED"));
      tx.onabort = () => reject(tx.error ?? new Error("GUARDIAN_CACHE_WRITE_ABORTED"));
    });
  }
}

/** Encrypted, read-only offline cache of guardian and active-student relationship references. */
export class GuardianSnapshotCache {
  private deviceId: string | null = null;
  constructor(private readonly vault: LocalDataVault, private readonly persistence: GuardianSnapshotPersistence) {}

  async unlock(deviceId: string): Promise<void> {
    if (!UUID.test(deviceId)) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    this.deviceId = deviceId;
    await this.vault.unlock();
  }
  lock(): void { this.vault.lock(); }
  async revoke(deviceId = this.deviceId ?? ""): Promise<void> {
    if (!UUID.test(deviceId)) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    this.deviceId = deviceId;
    this.vault.lock();
    await this.persistence.markRevoked(deviceId);
  }
  get boundDeviceId(): string | null { return this.deviceId; }
  get isUnlocked(): boolean { return this.vault.isUnlocked; }

  async replace(value: unknown): Promise<void> {
    const deviceId = this.deviceId;
    if (!deviceId) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    if (!this.vault.isUnlocked) throw new Error("LOCAL_VAULT_LOCKED");
    const snapshot = validateSnapshot(value);
    const rows: StoredGuardianSnapshot[] = [];
    for (const guardian of snapshot.guardians) {
      const context = this.context(guardian.syncVersion);
      rows.push({ id: globalThis.crypto.randomUUID(), context,
        payload: await this.vault.encrypt({ kind: "guardian", value: guardian }, context) });
    }
    for (const link of snapshot.studentGuardians) {
      const context = this.context(link.syncVersion);
      rows.push({ id: globalThis.crypto.randomUUID(), context,
        payload: await this.vault.encrypt({ kind: "student_guardian", value: link }, context) });
    }
    const markerContext = this.context(1);
    rows.push({ id: "__snapshot__", context: markerContext,
      payload: await this.vault.encrypt({ kind: "snapshot_marker", version: 1 }, markerContext) });
    if (!this.vault.isUnlocked) throw new Error("LOCAL_VAULT_LOCKED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    await this.persistence.replace(rows, deviceId);
  }

  async read(): Promise<GuardianSnapshot> {
    const deviceId = this.deviceId;
    if (!deviceId) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    if (!this.vault.isUnlocked) throw new Error("LOCAL_VAULT_LOCKED");
    const rows = await this.persistence.read();
    const guardians: GuardianReference[] = [];
    const studentGuardians: StudentGuardianReference[] = [];
    let initialized = false;
    for (const row of rows) {
      const decoded = await this.vault.decrypt(row.payload, row.context);
      if (decoded.kind === "guardian") guardians.push(decoded.value as GuardianReference);
      else if (decoded.kind === "student_guardian") studentGuardians.push(decoded.value as StudentGuardianReference);
      else if (decoded.kind === "snapshot_marker" && decoded.version === 1 && row.id === "__snapshot__") initialized = true;
      else throw new Error("GUARDIAN_CACHE_CORRUPT");
    }
    if (!initialized) throw new Error("GUARDIAN_SNAPSHOT_NOT_INITIALIZED");
    return validateSnapshot({ guardians, studentGuardians });
  }

  async hasSnapshot(): Promise<boolean> {
    const deviceId = this.deviceId;
    if (!deviceId) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    if (!this.vault.isUnlocked) throw new Error("LOCAL_VAULT_LOCKED");
    const rows = await this.persistence.read();
    return rows.some(row => row.id === "__snapshot__");
  }

  async markNeedsSnapshot(deviceId = this.deviceId ?? ""): Promise<void> {
    if (!UUID.test(deviceId)) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    await this.persistence.markNeedsSnapshot(deviceId);
  }

  async needsSnapshot(deviceId = this.deviceId ?? ""): Promise<boolean> {
    return (await this.needsSnapshotToken(deviceId)) !== null;
  }

  async needsSnapshotToken(deviceId = this.deviceId ?? ""): Promise<string | null> {
    if (!UUID.test(deviceId)) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    return this.persistence.needsSnapshotToken(deviceId);
  }

  async clearNeedsSnapshot(deviceId: string, expectedToken: string): Promise<void> {
    if (!UUID.test(deviceId) || !expectedToken) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    if (await this.persistence.isRevoked(deviceId)) throw new Error("GUARDIAN_CACHE_REVOKED");
    await this.persistence.clearNeedsSnapshot(deviceId, expectedToken);
  }

  async applyTombstones(changes: GuardianSyncChange[]): Promise<void> {
    if (!Array.isArray(changes)) throw new Error("GUARDIAN_TOMBSTONE_INVALID");
    const snapshot = await this.read();
    let guardians = snapshot.guardians;
    let studentGuardians = snapshot.studentGuardians;
    for (const change of changes) {
      if (change.entityType !== "guardian" && change.entityType !== "student_guardian") continue;
      const tombstone = change.data?.tombstone;
      if (!tombstone) continue;
      if (!Number.isSafeInteger(change.changeVersion) || change.changeVersion < 1 ||
          tombstone.id !== change.entityId || tombstone.version !== change.changeVersion ||
          !validTimestamp(tombstone.deletedAt)) throw new Error("GUARDIAN_TOMBSTONE_INVALID");
      if (change.entityType === "guardian") {
        const current = guardians.find(row => row.id === change.entityId);
        if (current && current.syncVersion <= tombstone.version) {
          guardians = guardians.filter(row => row.id !== change.entityId);
          studentGuardians = studentGuardians.filter(row => row.guardianId !== change.entityId);
        }
      } else {
        const match = change.entityId.match(/^([0-9a-f-]{36}):([0-9a-f-]{36})$/i);
        if (!match || !UUID.test(match[1]) || !UUID.test(match[2])) throw new Error("GUARDIAN_TOMBSTONE_INVALID");
        studentGuardians = studentGuardians.filter(row =>
          !(row.studentId === match[1] && row.guardianId === match[2] && row.syncVersion <= tombstone.version));
      }
    }
    const linkedGuardianIds = new Set(studentGuardians.map(row => row.guardianId));
    guardians = guardians.filter(row => linkedGuardianIds.has(row.id));
    await this.replace({ guardians, studentGuardians });
  }

  clear(): Promise<void> {
    if (!this.deviceId) throw new Error("GUARDIAN_CACHE_DEVICE_REQUIRED");
    return this.persistence.clear(this.deviceId);
  }

  private context(version: number): SyncEncryptionContext {
    return { idempotencyKey: globalThis.crypto.randomUUID(), aggregateType: "guardian.snapshot",
      aggregateId: globalThis.crypto.randomUUID(), sequence: version, baseVersion: version - 1 };
  }
}

export function createGuardianSnapshotCache(
  scopedDatabaseName: string,
  factory: IDBFactory = indexedDB,
  cryptoProvider: Crypto = globalThis.crypto,
): GuardianSnapshotCache {
  const keys = new IndexedDbDeviceKeyStore(factory, cryptoProvider, Date.now, scopedDatabaseName + "-keys");
  return new GuardianSnapshotCache(new LocalDataVault(keys, cryptoProvider),
    new IndexedDbGuardianSnapshotPersistence(factory, scopedDatabaseName + "-guardians"));
}

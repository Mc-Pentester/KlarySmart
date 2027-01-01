import { IndexedDbDeviceKeyStore, SyncPayloadCipher, type EncryptedSyncPayload } from "./crypto.js";

export interface LocalTimetableSlot {
  id: string;
  syncVersion: number;
  academicYearId: string;
  schoolClassId: string;
  subjectId: string;
  teacherId: string;
  classroomId: string;
  className: string;
  subjectName: string;
  teacherName: string;
  roomName: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
  syncState?: "PENDING" | "PENDING_DELETE" | "SYNCED" | "CONFLICT";
}
interface StoredSlot {
  id: string;
  context: { idempotencyKey: string; aggregateType: string; aggregateId: string; sequence: number; baseVersion: number };
  payload: EncryptedSyncPayload;
}
const DB_VERSION = 1;
const STORE = "slots";
const META = "meta";
const CONTEXT = {
  idempotencyKey: "70000000-0000-4000-8000-000000000001",
  aggregateType: "timetable_snapshot",
  aggregateId: "70000000-0000-4000-8000-000000000002",
  sequence: 1,
  baseVersion: 0,
};
function validSlot(value: unknown): value is LocalTimetableSlot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && Number.isSafeInteger(row.syncVersion) && Number(row.syncVersion) >= 1 && typeof row.academicYearId === "string" &&
    typeof row.schoolClassId === "string" && typeof row.subjectId === "string" &&
    typeof row.teacherId === "string" && typeof row.classroomId === "string" &&
    typeof row.className === "string" && typeof row.subjectName === "string" &&
    typeof row.teacherName === "string" && typeof row.roomName === "string" &&
    Number.isInteger(row.weekday) && Number(row.weekday) >= 1 && Number(row.weekday) <= 6 &&
    typeof row.startsAt === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(row.startsAt) &&
    typeof row.endsAt === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(row.endsAt) &&
    row.startsAt < row.endsAt;
}

/** Encrypted, tenant-scoped cache for read-only timetable snapshots. */
export class TimetableSnapshotCache {
  private database?: Promise<IDBDatabase>;
  private readonly keyStore: IndexedDbDeviceKeyStore;
  private readonly cipher: SyncPayloadCipher;
  constructor(
    organizationId: string,
    membershipId: string,
    private readonly factory: IDBFactory = indexedDB,
    cryptoProvider: Crypto = globalThis.crypto,
  ) {
    const scope = [organizationId, membershipId].map(value => value.toLowerCase()).join("-");
    const name = "klarysmart-timetable-" + scope;
    this.keyStore = new IndexedDbDeviceKeyStore(factory, cryptoProvider, Date.now, name + "-keys");
    this.cipher = new SyncPayloadCipher(this.keyStore, cryptoProvider);
    this.databaseName = name;
  }
  private readonly databaseName: string;
  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
        if (!request.result.objectStoreNames.contains(META)) request.result.createObjectStore(META, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Cache du planning indisponible."));
      request.onblocked = () => reject(new Error("Mise à niveau du cache du planning bloquée."));
    });
    return this.database;
  }
  async replace(slots: LocalTimetableSlot[], options: { resolvePendingDeletes?: string[]; resolveConflicts?: string[] } = {}): Promise<void> {
    if (!Array.isArray(slots) || slots.length > 5000 || slots.some(row => !validSlot(row)) ||
        new Set(slots.map(row => row.id)).size !== slots.length) {
      throw new Error("Snapshot du planning invalide ou trop volumineux.");
    }
    const existing = await this.read().catch(() => [] as LocalTimetableSlot[]);
    const incoming = new Map(slots.map(slot => [slot.id, slot]));
    for (const local of existing) {
      if (local.syncState === "PENDING_DELETE") {
        const requested = incoming.get(local.id);
        if (requested?.syncState === "CONFLICT") continue;
        // Resolve only deletes whose outbox operation is no longer retryable.
        // If the authoritative row still exists, restore it as an explicit conflict.
        if (!options.resolvePendingDeletes?.includes(local.id)) incoming.set(local.id, local);
        else {
          const server = incoming.get(local.id);
          if (server) incoming.set(local.id, { ...server, syncState: "CONFLICT" });
        }
        continue;
      }
      if (local.syncState === "PENDING" || local.syncState === "CONFLICT") {
        if (local.syncState === "CONFLICT" && options.resolveConflicts?.includes(local.id)) continue;
        const server = incoming.get(local.id);
        if (local.syncState === "CONFLICT" || !server || local.syncVersion > server.syncVersion) incoming.set(local.id, local);
      }
    }
    const merged = [...incoming.values()];
    const rows: StoredSlot[] = await Promise.all(merged.map(async slot => ({
      id: slot.id, context: { ...CONTEXT, aggregateId: slot.id },
      payload: await this.cipher.encrypt(slot as unknown as Record<string, unknown>, { ...CONTEXT, aggregateId: slot.id }),
    })));
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, META], "readwrite");
      const store = tx.objectStore(STORE);
      store.clear();
      for (const row of rows) store.put(row);
      tx.objectStore(META).put({ id: "snapshot", initialized: true });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Écriture du planning impossible."));
      tx.onabort = () => reject(tx.error ?? new Error("Écriture du planning interrompue."));
    });
  }
  async upsert(slot: LocalTimetableSlot): Promise<void> {
    if (!validSlot(slot)) throw new Error("Donnée locale du planning invalide.");
    const current = await this.read().catch(() => [] as LocalTimetableSlot[]);
    const next = current.filter(row => row.id !== slot.id);
    next.push(slot);
    await this.replace(next);
  }
  async setSyncState(slotId: string, syncState: "SYNCED" | "CONFLICT"): Promise<void> {
    const current = await this.read();
    const slot = current.find(row => row.id === slotId);
    if (!slot) return;
    await this.replace(current.map(row => row.id === slotId ? { ...row, syncState } : row));
  }
  async remove(slotId: string): Promise<void> {
    const current = await this.read().catch(() => [] as LocalTimetableSlot[]);
    await this.replace(current.filter(row => row.id !== slotId));
  }
  async read(): Promise<LocalTimetableSlot[]> {
    const db = await this.open();
    const initialized = await new Promise<boolean>((resolve, reject) => {
      const request = db.transaction(META, "readonly").objectStore(META).get("snapshot");
      request.onsuccess = () => resolve(request.result?.initialized === true);
      request.onerror = () => reject(request.error ?? new Error("État du cache du planning indisponible."));
    });
    if (!initialized) throw new Error("TIMETABLE_SNAPSHOT_REQUIRED");
    const rows = await new Promise<StoredSlot[]>((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => resolve(request.result as StoredSlot[]);
      request.onerror = () => reject(request.error ?? new Error("Lecture du planning impossible."));
    });
    const result: LocalTimetableSlot[] = [];
    for (const row of rows) {
      const value = await this.cipher.decrypt(row.payload, row.context);
      if (!validSlot(value)) throw new Error("Donnée locale du planning invalide.");
      result.push(value);
    }
    return result.sort((a, b) => a.weekday - b.weekday || a.startsAt.localeCompare(b.startsAt) || a.className.localeCompare(b.className) || a.id.localeCompare(b.id));
  }
  async purge(): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, META], "readwrite");
      tx.objectStore(STORE).clear();
      tx.objectStore(META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Purge du planning impossible."));
      tx.onabort = () => reject(tx.error ?? new Error("Purge du planning interrompue."));
    });
    await this.keyStore.destroy();
  }
  async close(): Promise<void> {
    const pending = this.database;
    this.database = undefined;
    if (pending) (await pending.catch(() => undefined))?.close();
    await this.keyStore.close();
  }
}

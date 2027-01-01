import { SYNC_DATABASE_VERSION, SYNC_OBJECT_STORE_NAMES } from "./database.js";
import { isEncryptedSyncPayload, type EncryptedSyncPayload, type SyncEncryptionContext, SyncPayloadCipher } from "./crypto.js";

export type SyncQueueState = "PENDING" | "IN_FLIGHT" | "BLOCKED";

export interface SyncQueueEntry {
  id: string;
  idempotencyKey: string;
  aggregateType: string;
  aggregateId: string;
  operationKind: "CREATE" | "UPDATE" | "DELETE";
  sequence: number;
  baseVersion: number;
  payload: Record<string, unknown>;
  createdAt: number;
  state: SyncQueueState;
  attempts: number;
  nextAttemptAt: number;
  leaseUntil: number | null;
  lastError: string | null;
}

export interface SyncQueueStore {
  all(): Promise<SyncQueueEntry[]>;
  put(entry: SyncQueueEntry): Promise<void>;
  insert(entry: SyncQueueEntry): Promise<void>;
  claimDue(now: number, leaseMs: number, batchSize: number): Promise<SyncQueueEntry[]>;
  remove(id: string): Promise<void>;
}

export type SyncSendResult =
  | { status: "accepted"; serverVersion: number }
  | { status: "conflict"; code: string }
  | { status: "retry"; code: string };

const MAX_BATCH_SIZE = 50;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_RETRY_DELAY_MS = 5 * 60 * 1000;

function payloadSize(payload: Record<string, unknown>): number {
  return new TextEncoder().encode(JSON.stringify(payload)).byteLength;
}

function validUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export class SyncOutbox {
  constructor(
    private readonly store: SyncQueueStore,
    private readonly now: () => number = Date.now,
    private readonly makeId: () => string = () => crypto.randomUUID(),
    private readonly cipher?: SyncPayloadCipher,
  ) {}

  async enqueue(input: Omit<SyncQueueEntry, "id" | "state" | "attempts" | "nextAttemptAt" | "leaseUntil" | "lastError" | "createdAt">): Promise<SyncQueueEntry> {
    if (!validUuid(input.idempotencyKey) || !validUuid(input.aggregateId) ||
        !/^[a-z][a-z0-9_.-]{1,63}$/.test(input.aggregateType) ||
        !["CREATE", "UPDATE", "DELETE"].includes(input.operationKind) ||
        (input.operationKind === "CREATE" && (input.baseVersion !== 0 || input.sequence !== 1)) ||
        (input.operationKind !== "CREATE" && (input.baseVersion < 1 || input.sequence !== input.baseVersion + 1)) ||
        (input.operationKind === "DELETE" && Object.keys(input.payload ?? {}).length !== 0) ||
        !Number.isSafeInteger(input.sequence) || input.sequence < 1 ||
        !Number.isSafeInteger(input.baseVersion) || input.baseVersion < 0 ||
        !input.payload || typeof input.payload !== "object" || Array.isArray(input.payload) ||
        payloadSize(input.payload) > MAX_PAYLOAD_BYTES) {
      throw new Error("Invalid or oversized offline operation.");
    }

    const context: SyncEncryptionContext = {
      idempotencyKey: input.idempotencyKey,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      sequence: input.sequence,
      baseVersion: input.baseVersion,
    };
    const existing = await this.store.all();
    const duplicate = existing.find((entry) => entry.idempotencyKey === input.idempotencyKey);
    if (duplicate) {
      const duplicatePayload = this.cipher
        ? (isEncryptedSyncPayload(duplicate.payload)
          ? await this.cipher.decrypt(duplicate.payload as unknown as EncryptedSyncPayload, context)
          : duplicate.payload)
        : duplicate.payload;
      if (duplicate.aggregateType !== input.aggregateType ||
          duplicate.aggregateId !== input.aggregateId ||
          duplicate.operationKind !== input.operationKind ||
          duplicate.sequence !== input.sequence ||
          duplicate.baseVersion !== input.baseVersion ||
          JSON.stringify(duplicatePayload) !== JSON.stringify(input.payload)) {
        throw new Error("Idempotency key reused with different content.");
      }
      return duplicate;
    }
    if (existing.some((entry) => entry.aggregateType === input.aggregateType &&
        entry.aggregateId === input.aggregateId && entry.sequence === input.sequence)) {
      throw new Error("Aggregate sequence already queued.");
    }

    const entry: SyncQueueEntry = {
      ...input,
      payload: this.cipher
        ? await this.cipher.encrypt(input.payload, context) as unknown as Record<string, unknown>
        : input.payload,
      id: this.makeId(),
      createdAt: this.now(),
      state: "PENDING",
      attempts: 0,
      nextAttemptAt: this.now(),
      leaseUntil: null,
      lastError: null,
    };
    try {
      await this.store.insert(entry);
      return entry;
    } catch (error) {
      const latest = await this.store.all();
      const racedDuplicate = latest.find((candidate) => candidate.idempotencyKey === input.idempotencyKey);
      if (racedDuplicate && racedDuplicate.aggregateType === input.aggregateType &&
          racedDuplicate.aggregateId === input.aggregateId && racedDuplicate.operationKind === input.operationKind && racedDuplicate.sequence === input.sequence &&
          racedDuplicate.baseVersion === input.baseVersion) {
        const racedPayload = this.cipher && isEncryptedSyncPayload(racedDuplicate.payload)
          ? await this.cipher.decrypt(racedDuplicate.payload as unknown as EncryptedSyncPayload, context)
          : racedDuplicate.payload;
        if (JSON.stringify(racedPayload) === JSON.stringify(input.payload)) return racedDuplicate;
      }
      throw error;
    }
  }

  async pendingCount(): Promise<number> {
    return (await this.store.all()).filter((entry) => entry.state !== "BLOCKED").length;
  }

  async blockedEntries(): Promise<SyncQueueEntry[]> {
    return (await this.store.all()).filter((entry) => entry.state === "BLOCKED");
  }

  async entries(): Promise<SyncQueueEntry[]> {
    return this.store.all();
  }

  async discardBlockedAggregate(aggregateType:string,aggregateId:string):Promise<number> {
    const matching=(await this.store.all()).filter(entry=>entry.aggregateType===aggregateType&&entry.aggregateId===aggregateId);
    if(matching.some(entry=>entry.state!=="BLOCKED"))throw new Error("SYNC_AGGREGATE_HAS_PENDING_OPERATIONS");
    for(const entry of matching)await this.store.remove(entry.id);
    return matching.length;
  }

  async flush(
    send: (entry: SyncQueueEntry) => Promise<SyncSendResult>,
    options: { batchSize?: number; leaseMs?: number } = {},
  ): Promise<{ accepted: number; blocked: number; retried: number }> {
    const batchSize = Math.min(MAX_BATCH_SIZE, Math.max(1, Math.floor(options.batchSize ?? 10)));
    const leaseMs = Math.max(5_000, Math.min(120_000, options.leaseMs ?? 30_000));
    const due = await this.store.claimDue(this.now(), leaseMs, batchSize);

    let accepted = 0, blocked = 0, retried = 0;
    for (const entry of due) {
      let outbound = entry;
      if (this.cipher) {
        try {
          const context: SyncEncryptionContext = {
            idempotencyKey: entry.idempotencyKey,
            aggregateType: entry.aggregateType,
            aggregateId: entry.aggregateId,
            sequence: entry.sequence,
            baseVersion: entry.baseVersion,
          };
          if (!isEncryptedSyncPayload(entry.payload)) throw new Error("Missing encrypted envelope.");
          outbound = {
            ...entry,
            payload: await this.cipher.decrypt(entry.payload as unknown as EncryptedSyncPayload, context),
          };
        } catch {
          await this.store.put({ ...entry, state: "BLOCKED", leaseUntil: null, lastError: "ENCRYPTED_PAYLOAD_INVALID" });
          blocked++;
          continue;
        }
      }
      try {
        const result = await send(outbound);
        if (result.status === "accepted") {
          await this.store.remove(entry.id);
          accepted++;
        } else if (result.status === "conflict") {
          await this.store.put({ ...entry, state: "BLOCKED", leaseUntil: null, lastError: result.code });
          blocked++;
        } else {
          await this.scheduleRetry(entry, result.code);
          retried++;
        }
      } catch {
        await this.scheduleRetry(entry, "NETWORK_OR_SERVER_UNAVAILABLE");
        retried++;
      }
    }
    return { accepted, blocked, retried };
  }

  private async scheduleRetry(entry: SyncQueueEntry, code: string): Promise<void> {
    const attempts = entry.attempts + 1;
    const delay = Math.min(MAX_RETRY_DELAY_MS, 1_000 * 2 ** Math.min(attempts - 1, 9));
    await this.store.put({
      ...entry,
      state: "PENDING",
      attempts,
      nextAttemptAt: this.now() + delay,
      leaseUntil: null,
      lastError: code.slice(0, 80),
    });
  }
}

const DB_NAME = "klarysmart-sync";
const DB_VERSION = SYNC_DATABASE_VERSION;
const STORE_NAME = "outbox";

export class IndexedDbSyncQueueStore implements SyncQueueStore {
  private database?: Promise<IDBDatabase>;

  constructor(private readonly factory: IDBFactory = indexedDB, private readonly databaseName: string = DB_NAME) {}

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, DB_VERSION);
      request.onupgradeneeded = (event) => {
        const oldVersion = event.oldVersion;
        const db = request.result;
        const store = db.objectStoreNames.contains(STORE_NAME)
          ? request.transaction!.objectStore(STORE_NAME)
          : db.createObjectStore(STORE_NAME, { keyPath: "id" });
        if (!store.indexNames.contains("idempotencyKey")) store.createIndex("idempotencyKey", "idempotencyKey", { unique: true });
        if (!store.indexNames.contains("aggregateSequence")) store.createIndex("aggregateSequence", ["aggregateType", "aggregateId", "sequence"], { unique: true });
        for (const name of SYNC_OBJECT_STORE_NAMES) {
          if (name !== STORE_NAME && !db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: "id" });
          }
        }
        if (oldVersion < 3) {
          const cursorRequest = store.openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            const entry = cursor.value as Partial<SyncQueueEntry>;
            if (!entry.operationKind) {
              const payload = entry.payload && typeof entry.payload === "object" ? entry.payload : {};
              const emptyPayload = Object.keys(payload).length === 0;
              const operationKind = entry.baseVersion === 0 ? "CREATE" : emptyPayload ? "DELETE" : "UPDATE";
              cursor.update({ ...entry, operationKind });
            }
            cursor.continue();
          };
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable."));
      request.onblocked = () => reject(new Error("IndexedDB upgrade is blocked."));
    });
    return this.database;
  }

  async all(): Promise<SyncQueueEntry[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result as SyncQueueEntry[]);
      request.onerror = () => reject(request.error ?? new Error("Unable to read sync queue."));
    });
  }

  async put(entry: SyncQueueEntry): Promise<void> {
    if (!isEncryptedSyncPayload(entry.payload)) throw new Error("IndexedDB sync queue accepts encrypted payloads only.");
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Unable to persist sync queue."));
      tx.onabort = () => reject(tx.error ?? new Error("Sync queue transaction aborted."));
    });
  }


  async insert(entry: SyncQueueEntry): Promise<void> {
    if (!isEncryptedSyncPayload(entry.payload)) throw new Error("IndexedDB sync queue accepts encrypted payloads only.");
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).add(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Duplicate sync operation."));
      tx.onabort = () => reject(tx.error ?? new Error("Sync queue transaction aborted."));
    });
  }

  async claimDue(now: number, leaseMs: number, batchSize: number): Promise<SyncQueueEntry[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const request = store.getAll();
      let claimed: SyncQueueEntry[] = [];
      request.onsuccess = () => {
        const entries = (request.result as SyncQueueEntry[]).sort((a, b) => {
          const ak = a.aggregateType + ":" + a.aggregateId;
          const bk = b.aggregateType + ":" + b.aggregateId;
          return ak.localeCompare(bk) || a.sequence - b.sequence || a.createdAt - b.createdAt;
        });
        const firstByAggregate = new Set<string>();
        for (const entry of entries) {
          const aggregate = entry.aggregateType + ":" + entry.aggregateId;
          if (firstByAggregate.has(aggregate)) continue;
          firstByAggregate.add(aggregate);
          if (entry.state === "BLOCKED" || entry.nextAttemptAt > now ||
              (entry.state === "IN_FLIGHT" && (entry.leaseUntil ?? 0) > now)) continue;
          const leased = { ...entry, state: "IN_FLIGHT" as const, leaseUntil: now + leaseMs };
          store.put(leased);
          claimed.push(leased);
          if (claimed.length >= batchSize) break;
        }
      };
      tx.oncomplete = () => resolve(claimed);
      tx.onerror = () => reject(tx.error ?? new Error("Unable to claim sync operations."));
      tx.onabort = () => reject(tx.error ?? new Error("Sync claim transaction aborted."));
    });
  }

  async remove(id: string): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Unable to acknowledge sync operation."));
      tx.onabort = () => reject(tx.error ?? new Error("Sync queue transaction aborted."));
    });
  }
}

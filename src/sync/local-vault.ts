import {
  SyncPayloadCipher,
  type DeviceKeyStore,
  type EncryptedSyncPayload,
  type SyncEncryptionContext,
} from "./crypto.js";

const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

class SessionKeyStore implements DeviceKeyStore {
  private key: CryptoKey | null = null;

  set(key: CryptoKey): void { this.key = key; }
  clear(): void { this.key = null; }

  async getOrCreate(): Promise<CryptoKey> {
    if (!this.key) throw new Error("LOCAL_VAULT_LOCKED");
    return this.key;
  }

  async destroy(): Promise<void> { this.clear(); }
}

export interface LocalVaultOptions {
  idleTimeoutMs?: number;
  now?: () => number;
}

/**
 * App-level lock boundary for local encrypted data.
 * Does not cache domain records or alter the existing synchronization stores.
 */
export class LocalDataVault {
  private readonly sessionKeys = new SessionKeyStore();
  private readonly cipher: SyncPayloadCipher;
  private readonly idleTimeoutMs: number;
  private readonly now: () => number;
  private lastActivityAt: number | null = null;
  private generation = 0;
  private keyLifecycle: Promise<void> = Promise.resolve();

  constructor(
    private readonly persistentKeys: DeviceKeyStore,
    cryptoProvider: Crypto = globalThis.crypto,
    options: LocalVaultOptions = {},
  ) {
    this.cipher = new SyncPayloadCipher(this.sessionKeys, cryptoProvider);
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    if (!Number.isSafeInteger(this.idleTimeoutMs) || this.idleTimeoutMs < 1_000) {
      throw new Error("Invalid local vault idle timeout.");
    }
  }

  get isUnlocked(): boolean {
    this.expireIfIdle();
    return this.lastActivityAt !== null;
  }

  private enqueueKeyLifecycle<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.keyLifecycle.then(operation);
    this.keyLifecycle = result.then(() => undefined, () => undefined);
    return result;
  }

  async unlock(): Promise<void> {
    const generation = this.generation;
    await this.enqueueKeyLifecycle(async () => {
      if (generation !== this.generation) throw new Error("LOCAL_VAULT_LOCKED");
      const key = await this.persistentKeys.getOrCreate();
      if (generation !== this.generation) throw new Error("LOCAL_VAULT_LOCKED");
      if (key.type !== "secret" || key.extractable ||
          key.algorithm.name !== "AES-GCM" ||
          (key.algorithm as AesKeyAlgorithm).length !== 256 ||
          !key.usages.includes("encrypt") || !key.usages.includes("decrypt")) {
        throw new Error("Stored device encryption key is invalid.");
      }
      this.generation++;
      this.sessionKeys.set(key);
      this.lastActivityAt = this.now();
    });
  }

  lock(): void {
    this.generation++;
    this.sessionKeys.clear();
    this.lastActivityAt = null;
  }

  async purgeDeviceKey(): Promise<void> {
    this.lock();
    await this.enqueueKeyLifecycle(async () => {
      await this.persistentKeys.destroy();
      // Also invalidate an unlock requested while the purge was pending.
      this.lock();
    });
  }

  async encrypt(
    payload: Record<string, unknown>,
    context: SyncEncryptionContext,
  ): Promise<EncryptedSyncPayload> {
    this.assertUnlocked();
    const generation = this.generation;
    const result = await this.cipher.encrypt(payload, context);
    this.assertSameSession(generation);
    this.touch();
    return result;
  }

  async decrypt(
    payload: EncryptedSyncPayload,
    context: SyncEncryptionContext,
  ): Promise<Record<string, unknown>> {
    this.assertUnlocked();
    const generation = this.generation;
    const result = await this.cipher.decrypt(payload, context);
    this.assertSameSession(generation);
    this.touch();
    return result;
  }

  private assertUnlocked(): void {
    this.expireIfIdle();
    if (this.lastActivityAt === null) throw new Error("LOCAL_VAULT_LOCKED");
  }

  private assertSameSession(generation: number): void {
    this.assertUnlocked();
    if (generation !== this.generation) throw new Error("LOCAL_VAULT_LOCKED");
  }

  private touch(): void { this.lastActivityAt = this.now(); }

  private expireIfIdle(): void {
    if (this.lastActivityAt !== null && this.now() - this.lastActivityAt >= this.idleTimeoutMs) {
      this.lock();
    }
  }
}

import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { test } from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { FinanceSnapshotCache } from "../src/sync/finance-cache.js";

const organizationId = "74000000-0000-4000-8000-000000000001";
const membershipId = "74000000-0000-4000-8000-000000000002";
const cryptoProvider = webcrypto as unknown as Crypto;
const data = {
  accounts: [{ id: "account-1", name: "Caisse principale", balance: "1250.00" }],
  fees: [{ id: "fee-1", name: "Frais de scolarité", amount: "5000.00" }],
  invoices: [{ id: "invoice-1", studentName: "Élève confidentiel", amount: "5000.00" }],
  openInvoices: [],
  payments: [{ id: "payment-1", receiptNumber: "REC-001", studentName: "Élève confidentiel" }],
  expenses: [],
  pagination: { invoices: { page: 1, limit: 20, total: 1 }, openInvoices: { page: 1, limit: 20, total: 0 }, payments: { page: 1, limit: 20, total: 1 }, expenses: { page: 1, limit: 20, total: 0 } },
  totals: { received: [], spent: [], receivables: [] },
};

test("finance snapshot requires an explicit vault unlock and survives reopening encrypted", async () => {
  const factory = new IDBFactory();
  const first = new FinanceSnapshotCache(organizationId, membershipId, factory, cryptoProvider);
  await assert.rejects(() => first.replace(data), /LOCAL_VAULT_LOCKED/);
  await first.unlock();
  const saved = await first.replace(data);
  await first.close();

  const databaseName = "klarysmart-finance-" + [organizationId, membershipId].join("-");
  const raw = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(databaseName, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const stored = await new Promise<Array<{ payload: { ciphertext: string } }>>((resolve, reject) => {
    const request = raw.transaction("finance-snapshot", "readonly").objectStore("finance-snapshot").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  raw.close();
  assert.equal(stored.length, 1);
  assert.equal(JSON.stringify(stored).includes("Élève confidentiel"), false);
  assert.equal(typeof stored[0]?.payload.ciphertext, "string");

  const second = new FinanceSnapshotCache(organizationId, membershipId, factory, cryptoProvider);
  await second.unlock();
  assert.deepEqual(await second.read(), saved);
  await second.close();
});

test("finance snapshots are isolated by organization and membership", async () => {
  const factory = new IDBFactory();
  const first = new FinanceSnapshotCache(organizationId, membershipId, factory, cryptoProvider);
  const second = new FinanceSnapshotCache(organizationId, "74000000-0000-4000-8000-000000000003", factory, cryptoProvider);
  await first.unlock();
  await first.replace(data);
  await second.unlock();
  await assert.rejects(() => second.read(), /FINANCE_SNAPSHOT_REQUIRED/);
  await first.close();
  await second.close();
});

test("invalid finance data cannot overwrite the last valid snapshot", async () => {
  const cache = new FinanceSnapshotCache(organizationId, membershipId, new IDBFactory(), cryptoProvider);
  await cache.unlock();
  const saved = await cache.replace(data);
  await assert.rejects(() => cache.replace({ accounts: [] }), /FINANCE_SNAPSHOT_INVALID/);
  assert.deepEqual(await cache.read(), saved);
  await cache.close();
});

test("locking the finance cache prevents further reads until it is unlocked again", async () => {
  const cache = new FinanceSnapshotCache(organizationId, membershipId, new IDBFactory(), cryptoProvider);
  await cache.unlock();
  await cache.replace(data);
  cache.lock();
  await assert.rejects(() => cache.read(), /LOCAL_VAULT_LOCKED/);
  await cache.unlock();
  assert.deepEqual((await cache.read()).data, data);
  await cache.close();
});

test("purging the finance cache removes the snapshot and its device key", async () => {
  const cache = new FinanceSnapshotCache(organizationId, membershipId, new IDBFactory(), cryptoProvider);
  await cache.unlock();
  await cache.replace(data);
  await cache.purge();
  assert.equal(await cache.hasSnapshot(), false);
  await cache.close();
});

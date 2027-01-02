import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { indexedDB } from "fake-indexeddb";
import { test } from "node:test";
import { IndexedDbFinanceSnapshotCache } from "../src/sync/finance-cache.js";

const cryptoProvider = webcrypto as unknown as Crypto;
const sample = {
  accounts: [{ id: "account-1", name: "Caisse principale", balance: "12500.00", currency: "HTG" }],
  invoices: [{ id: "invoice-1", studentName: "Donnée privée", amount: "2500.00" }],
  pagination: { invoices: { page: 1, limit: 20, total: 1 } },
};

function cache(name: string) {
  return new IndexedDbFinanceSnapshotCache(indexedDB, cryptoProvider, name, () => new Date("2027-01-01T12:00:00.000Z"));
}

test("stores and restores a finance snapshot encrypted and scoped to a membership", async () => {
  const first = cache("finance-cache-roundtrip");
  const saved = await first.save("organization-a:membership-a", sample);
  assert.equal(saved.updatedAt, "2027-01-01T12:00:00.000Z");
  await first.close();

  const reopened = cache("finance-cache-roundtrip");
  assert.deepEqual(await reopened.read("organization-a:membership-a"), {
    scope: "organization-a:membership-a",
    updatedAt: "2027-01-01T12:00:00.000Z",
    data: sample,
  });
  assert.equal(await reopened.read("organization-b:membership-b"), null);
  await reopened.close();
});

test("does not persist readable financial details in IndexedDB", async () => {
  const name = "finance-cache-encryption";
  const instance = cache(name);
  await instance.save("organization-a:membership-a", sample);
  await instance.close();

  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const stored = await new Promise<unknown>((resolve, reject) => {
    const request = db.transaction("snapshots", "readonly").objectStore("snapshots").get("organization-a:membership-a");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  assert.equal(JSON.stringify(stored).includes("Donnée privée"), false);
  assert.equal(JSON.stringify(stored).includes("12500.00"), false);
});

test("rejects oversized snapshots and invalid scopes", async () => {
  const instance = cache("finance-cache-validation");
  await assert.rejects(() => instance.save("x", sample), /Invalid finance cache scope/);
  await assert.rejects(() => instance.save("organization-a:membership-a", { note: "x".repeat(70_000) }), /64 KiB/);
  await instance.close();
});

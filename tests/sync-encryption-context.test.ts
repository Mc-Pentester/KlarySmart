import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { test } from "node:test";
import "fake-indexeddb/auto";
import { IndexedDbSyncClientStore, type SyncChange } from "../src/sync/client.js";

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Unable to delete IndexedDB database: ${name}`));
    request.onblocked = () => reject(new Error(`IndexedDB database deletion is blocked: ${name}`));
  });
}

test("encrypted Pull accepts UUID contexts for catalog, attendance and report-card records", async () => {
  const databaseName = "klarysmart-sync-context-regression";
  const store = new IndexedDbSyncClientStore(indexedDB, webcrypto as unknown as Crypto, databaseName);
  const now = "2026-12-24T12:00:00.000Z";
  const schoolClassId = "71000000-0000-4000-8000-000000000001";
  const subjectId = "71000000-0000-4000-8000-000000000002";
  const academicYearId = "71000000-0000-4000-8000-000000000006";
  const enrollmentId = "71000000-0000-4000-8000-000000000003";
  const attendanceId = "71000000-0000-4000-8000-000000000004";
  const reportCardId = "71000000-0000-4000-8000-000000000005";
  const changes: SyncChange[] = [
    { entityType: "school_class", entityId: schoolClassId, changeVersion: 1, data: { schoolClass: {
      id: schoolClassId, academicYearId, campusId: null,
      name: "6e année", code: "6A", educationStage: "PRIMARY", gradeLevel: "6",
      capacity: null, syncVersion: 1, createdAt: now, updatedAt: now,
    } } },
    { entityType: "subject", entityId: subjectId, changeVersion: 1, data: { subject: {
      id: subjectId, code: "MATH", name: "Mathématiques", syncVersion: 1, createdAt: now, updatedAt: now,
    } } },
    { entityType: "class_subject", entityId: [schoolClassId, academicYearId, subjectId].join(":"), changeVersion: 1, data: { classSubject: {
      schoolClassId, academicYearId, subjectId,
      syncVersion: 1, createdAt: now, updatedAt: now,
    } } },
    { entityType: "attendance_sheet", entityId: attendanceId, changeVersion: 1, data: { attendanceSheet: {
      id: attendanceId, schoolClassId, attendanceDate: "2026-12-24", syncVersion: 1,
      records: [{ enrollmentId, status: "PRESENT", reason: null }],
      createdAt: now, updatedAt: now, syncState: "SYNCED",
    } } },
    { entityType: "report_card", entityId: reportCardId, changeVersion: 1, data: { reportCard: { reportCard: {
      id: reportCardId, enrollmentId, academicYearId,
      period: "T1", status: "ISSUED", snapshot: { student: { firstName: "Marie" } },
      issuedAt: now, voidedAt: null, voidReason: null, syncVersion: 1,
    } } } },
  ];
  try {
    console.error("[sync-encryption-context] stage=applyChanges:start changes=" + changes.map(change => change.entityType).join(","));
    await store.applyChanges(changes, "context-regression-cursor");
    console.error("[sync-encryption-context] stage=applyChanges:done");
    const catalog = await store.catalog();
    console.error("[sync-encryption-context] stage=catalog:done");
    assert.equal(catalog.classes.length, 1);
    assert.equal(catalog.subjects.length, 1);
    assert.equal(catalog.classSubjects.length, 1);
    assert.equal((await store.attendanceSheets()).length, 1);
    console.error("[sync-encryption-context] stage=attendance:done");
    assert.equal((await store.reportCards()).length, 1);
    console.error("[sync-encryption-context] stage=report-cards:done");
  } finally {
    await store.close();
    await Promise.all([
      deleteDatabase(databaseName),
      deleteDatabase(databaseName + "-keys"),
    ]);
  }
});

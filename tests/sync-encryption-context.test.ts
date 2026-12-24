import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { test } from "node:test";
import "fake-indexeddb/auto";
import { IndexedDbSyncClientStore, type SyncChange } from "../src/sync/client.js";

test("encrypted Pull accepts UUID contexts for catalog, attendance and report-card records", async () => {
  const databaseName = "klarysmart-sync-context-regression";
  const store = new IndexedDbSyncClientStore(indexedDB, webcrypto as unknown as Crypto, databaseName);
  const now = "2026-12-24T12:00:00.000Z";
  const schoolClassId = "71000000-0000-4000-8000-000000000001";
  const subjectId = "71000000-0000-4000-8000-000000000002";
  const enrollmentId = "71000000-0000-4000-8000-000000000003";
  const attendanceId = "71000000-0000-4000-8000-000000000004";
  const reportCardId = "71000000-0000-4000-8000-000000000005";
  const changes: SyncChange[] = [
    { entityType: "school_class", entityId: schoolClassId, changeVersion: 1, data: { schoolClass: {
      id: schoolClassId, academicYearId: "71000000-0000-4000-8000-000000000006", campusId: null,
      name: "6e année", code: "6A", educationStage: "PRIMARY", gradeLevel: "6",
      capacity: null, syncVersion: 1, createdAt: now, updatedAt: now,
    } } },
    { entityType: "subject", entityId: subjectId, changeVersion: 1, data: { subject: {
      id: subjectId, code: "MATH", name: "Mathématiques", syncVersion: 1, createdAt: now, updatedAt: now,
    } } },
    { entityType: "class_subject", entityId: schoolClassId + ":" + subjectId, changeVersion: 1, data: { classSubject: {
      schoolClassId, academicYearId: "71000000-0000-4000-8000-000000000006", subjectId,
      syncVersion: 1, createdAt: now, updatedAt: now,
    } } },
    { entityType: "attendance_sheet", entityId: attendanceId, changeVersion: 1, data: { attendanceSheet: {
      id: attendanceId, schoolClassId, attendanceDate: "2026-12-24", syncVersion: 1,
      records: [{ enrollmentId, status: "PRESENT", reason: null }],
      createdAt: now, updatedAt: now, syncState: "SYNCED",
    } } },
    { entityType: "report_card", entityId: reportCardId, changeVersion: 1, data: { reportCard: {
      id: reportCardId, enrollmentId, academicYearId: "71000000-0000-4000-8000-000000000006",
      period: "T1", status: "ISSUED", snapshot: { student: { firstName: "Marie" } },
      issuedAt: now, voidedAt: null, voidReason: null, syncVersion: 1,
    } } },
  ];

  try {
    await store.applyChanges(changes, "context-regression-cursor");
    const catalog = await store.catalog();
    assert.equal(catalog.classes.length, 1);
    assert.equal(catalog.subjects.length, 1);
    assert.equal(catalog.classSubjects.length, 1);
    assert.equal((await store.attendanceSheets()).length, 1);
    assert.equal((await store.reportCards()).length, 1);
  } finally {
    indexedDB.deleteDatabase(databaseName);
    indexedDB.deleteDatabase(databaseName + "-keys");
  }
});

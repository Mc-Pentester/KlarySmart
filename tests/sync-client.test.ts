import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { test as nodeTest } from "node:test";
import { clearRememberedSyncScope, mergeEnrollmentSnapshotRows, PwaSyncClient, readRememberedSyncScope, rememberSyncScope, startPwaSync, SyncHttpError, syncDatabaseNameFor, type LocalStudent, type LocalCampus, type LocalAcademicYear, type LocalSchoolClass, type LocalSubject, type LocalClassSubject, type LocalEnrollment, type LocalAttendanceSheet, type LocalAssessment, type LocalReportCard, type SyncClientStore, type SyncChange } from "../src/sync/client.js";
import { SyncOutbox, type SyncQueueEntry, type SyncQueueStore } from "../src/sync/outbox.js";
import { studentIdentificationCode } from "../src/sync/student-code.js";

const student: LocalStudent = { id: "60000000-0000-4000-8000-000000000001", studentCode: studentIdentificationCode("60000000-0000-4000-8000-000000000001"),
  firstName: "Marie", lastName: "Jean", dateOfBirth: null, campusId: null, status: "ACTIVE", syncVersion: 1 };
class MemoryStore implements SyncClientStore {
  value: { deviceKey: string; deviceId: string | null; cursor: string | null; initialized: boolean; academicYearsInitialized?: boolean; catalogInitialized?: boolean; enrollmentsInitialized?: boolean; assessmentInitialized?:boolean; assessmentReadable?:boolean; reportCardsInitialized?:boolean; reportCardsReadable?:boolean; reportCardsSnapshotInProgress?:boolean; reportCardsSnapshotPageCursor?:string|null; reportCardsSnapshotHighWaterCursor?:string|null; attendanceInitialized?:boolean; attendanceReadable?:boolean; awaiting?: Array<{aggregateId:string;version:number}> } | null = null;
  records = new Map<string, LocalStudent>();
  campusRecords = new Map<string, LocalCampus>();
  academicYearRecords = new Map<string, LocalAcademicYear>();
  classRecords = new Map<string, LocalSchoolClass>();
  subjectRecords = new Map<string, LocalSubject>();
  classSubjectRecords = new Map<string, LocalClassSubject>();
  enrollmentRecords = new Map<string, LocalEnrollment>();
  assessmentRecords = new Map<string, LocalAssessment>();
  reportCardRecords = new Map<string, LocalReportCard>();
  reportCardStaging = new Map<string, LocalReportCard>();
  async state() { if(this.value?.initialized&&this.value.assessmentInitialized===undefined)this.value={...this.value,assessmentInitialized:true,assessmentReadable:false}; if(this.value?.initialized&&this.value.reportCardsInitialized===undefined)this.value={...this.value,reportCardsInitialized:true,reportCardsReadable:false}; return this.value; }
  async saveState(value: NonNullable<MemoryStore["value"]>) { this.value = { ...value }; }
  async students() { return [...this.records.values()]; }
  async campuses() { return [...this.campusRecords.values()]; }
  async academicYears() { return [...this.academicYearRecords.values()]; }
  async enrollments() { return [...this.enrollmentRecords.values()]; }
  async assessments() { return [...this.assessmentRecords.values()]; }
  async reportCards() { return [...this.reportCardRecords.values()]; }
  async applyReportCardSnapshot(rows:LocalReportCard[],complete:boolean,readable=true) { this.reportCardRecords=new Map((readable?rows:[]).map(row=>[row.reportCard.id,row]));this.value={...this.value!,reportCardsInitialized:complete,reportCardsReadable:readable}; }
  async beginReportCardSnapshot() { this.reportCardStaging.clear();this.value={...this.value!,reportCardsSnapshotInProgress:true,reportCardsSnapshotPageCursor:null,reportCardsSnapshotHighWaterCursor:null}; }
  async appendReportCardSnapshotPage(rows:LocalReportCard[],nextPageCursor:string|null,snapshotCursor:string) {
    if(this.value?.reportCardsSnapshotHighWaterCursor&&this.value.reportCardsSnapshotHighWaterCursor!==snapshotCursor)throw new Error("snapshot cursor changed");
    for(const row of rows)this.reportCardStaging.set(row.reportCard.id,row);
    this.value={...this.value!,reportCardsSnapshotInProgress:true,reportCardsSnapshotPageCursor:nextPageCursor,reportCardsSnapshotHighWaterCursor:snapshotCursor};
  }
  async commitReportCardSnapshot() {
    if(!this.value?.reportCardsSnapshotInProgress||!this.value.reportCardsSnapshotHighWaterCursor)throw new Error("snapshot staging missing");
    this.reportCardRecords=new Map(this.reportCardStaging);
    this.reportCardStaging.clear();
    this.value={...this.value,reportCardsInitialized:true,reportCardsReadable:true,
      reportCardsSnapshotInProgress:false,reportCardsSnapshotPageCursor:null,reportCardsSnapshotHighWaterCursor:null};
  }
  async upsertAssessment(row:LocalAssessment) { this.assessmentRecords.set(row.assessment.id,row); }
  async setAssessmentSyncState(id:string,syncState:"SYNCED"|"CONFLICT") { const row=this.assessmentRecords.get(id);if(row)this.assessmentRecords.set(id,{...row,syncState}); }
  async applyAssessmentSnapshot(rows:LocalAssessment[],complete:boolean,readable=true,excludedIds:readonly string[]=[]) { const merged=new Map<string,LocalAssessment>();for(const row of rows)merged.set(row.assessment.id,{...row,syncState:"SYNCED"});if(complete&&readable)for(const row of this.assessmentRecords.values())if(!excludedIds.includes(row.assessment.id)&&(row.syncState==="PENDING"||row.syncState==="CONFLICT")){const server=merged.get(row.assessment.id);if(!server||row.assessment.syncVersion>server.assessment.syncVersion)merged.set(row.assessment.id,row);}this.assessmentRecords=merged;this.value={...this.value!,assessmentInitialized:complete,assessmentReadable:readable}; }
  async upsertEnrollment(row:LocalEnrollment) { this.enrollmentRecords.set(row.id,row); }
  async setEnrollmentSyncState(id:string,syncState:"SYNCED"|"CONFLICT") { const row=this.enrollmentRecords.get(id); if(row)this.enrollmentRecords.set(id,{...row,syncState}); }
  async applyEnrollmentSnapshot(rows:LocalEnrollment[],complete:boolean,excludedIds:readonly string[] = []) { this.enrollmentRecords=new Map(mergeEnrollmentSnapshotRows(rows,[...this.enrollmentRecords.values()],complete,excludedIds).map(row=>[row.id,row])); this.value={...this.value!,enrollmentsInitialized:complete}; }
  async catalog() { return { classes:[...this.classRecords.values()], subjects:[...this.subjectRecords.values()], classSubjects:[...this.classSubjectRecords.values()] }; }
  async applyCatalogSnapshot(classes:LocalSchoolClass[],subjects:LocalSubject[],classSubjects:LocalClassSubject[],catalogComplete = true) { this.classRecords=new Map(classes.map(x=>[x.id,x]));this.subjectRecords=new Map(subjects.map(x=>[x.id,x]));this.classSubjectRecords=new Map(classSubjects.map(x=>[[x.schoolClassId,x.academicYearId,x.subjectId].join(":"),x]));this.value={...this.value!,catalogInitialized:catalogComplete}; }
  async upsertStudent(row: LocalStudent) { this.records.set(row.id, row); }
  async removeStudent(id: string) { this.records.delete(id); }
  async removeCampus(id: string) { this.campusRecords.delete(id); }
  async applySnapshot(rows: LocalStudent[], cursor: string, campuses: LocalCampus[] = [], academicYears: LocalAcademicYear[] = [], classes:LocalSchoolClass[] = [], subjects:LocalSubject[] = [], classSubjects:LocalClassSubject[] = [], catalogComplete = true, enrollments:LocalEnrollment[] = []) {
    this.records = new Map(rows.map(row => [row.id, row]));
    this.campusRecords = new Map(campuses.map(row => [row.id, row]));
    this.academicYearRecords = new Map(academicYears.map(row => [row.id, row]));
    this.classRecords = new Map(classes.map(row => [row.id,row])); this.subjectRecords = new Map(subjects.map(row => [row.id,row])); this.classSubjectRecords = new Map(classSubjects.map(row => [[row.schoolClassId,row.academicYearId,row.subjectId].join(":"),row]));
    this.enrollmentRecords = new Map(enrollments.map(row => [row.id,{...row,syncState:"SYNCED"}]));
    this.value = { ...this.value!, cursor, initialized: true, academicYearsInitialized: true, catalogInitialized:catalogComplete,assessmentInitialized:true,assessmentReadable:false };
  }
  async applyAcademicYearSnapshot(years: LocalAcademicYear[]) {
    this.academicYearRecords = new Map(years.map(row => [row.id, row]));
    this.value = { ...this.value!, academicYearsInitialized: true, catalogInitialized: true };
  }
  async applyChanges(changes: SyncChange[], cursor: string) {
    for (const change of changes) {
      if (change.entityType === "school_class") { if(change.data.tombstone)this.classRecords.delete(change.entityId); else if(change.data.schoolClass)this.classRecords.set(change.entityId,change.data.schoolClass); else throw new Error("Invalid class change");
      } else if (change.entityType === "subject") { if(change.data.tombstone)this.subjectRecords.delete(change.entityId); else if(change.data.subject)this.subjectRecords.set(change.entityId,change.data.subject); else throw new Error("Invalid subject change");
      } else if (change.entityType === "class_subject") { const key=change.entityId; if(change.data.tombstone)this.classSubjectRecords.delete(key); else if(change.data.classSubject)this.classSubjectRecords.set(key,change.data.classSubject); else throw new Error("Invalid class subject change");
      } else if (change.entityType === "report_card") {
        const current=this.reportCardRecords.get(change.entityId);
        if(current&&current.reportCard.syncVersion>=change.changeVersion)continue;
        if(change.data.reportCard)this.reportCardRecords.set(change.entityId,{reportCard:change.data.reportCard});
        else throw new Error("Invalid report-card change");
      } else if (change.entityType === "assessment") {
        const current=this.assessmentRecords.get(change.entityId);
        if(current&&current.assessment.syncVersion>change.changeVersion)continue;
        if(change.data.assessment)this.assessmentRecords.set(change.entityId,{...change.data.assessment,syncState:"SYNCED"});
        else throw new Error("Invalid assessment change");
      } else if (change.entityType === "student_enrollment") {
        const current = this.enrollmentRecords.get(change.entityId);
        if (current && current.syncVersion > change.changeVersion) continue;
        if (change.data.tombstone) this.enrollmentRecords.delete(change.entityId);
        else if (change.data.enrollment) this.enrollmentRecords.set(change.entityId,{...change.data.enrollment,syncState:"SYNCED"});
        else throw new Error("Invalid enrollment change");
      } else if (change.entityType === "academic_year") {
        const current = this.academicYearRecords.get(change.entityId);
        if (current && current.syncVersion >= change.changeVersion) continue;
        if (change.data.tombstone) this.academicYearRecords.delete(change.entityId);
        else if (change.data.academicYear) this.academicYearRecords.set(change.entityId, change.data.academicYear);
        else throw new Error("Invalid academic year change");
      } else if (change.entityType === "campus") {
        const current = this.campusRecords.get(change.entityId);
        if (current && current.syncVersion >= change.changeVersion) continue;
        if (change.data.tombstone) this.campusRecords.delete(change.entityId);
        else if (change.data.campus) this.campusRecords.set(change.entityId, change.data.campus);
        else throw new Error("Invalid campus change");
      } else if (change.data.tombstone) this.records.delete(change.entityId);
      else if (change.data.student) {
        const current = this.records.get(change.entityId);
        if (!current || current.syncVersion < change.changeVersion) this.records.set(change.entityId, change.data.student);
      }
    }
    this.value = { ...this.value!, cursor };
  }
}
class AttendanceMemoryStore extends MemoryStore {
  attendanceRecords = new Map<string,LocalAttendanceSheet>();
  async applyChanges(changes:SyncChange[],cursor:string) {
    for(const change of changes.filter(row=>row.entityType==="attendance_sheet")) {
      const current=this.attendanceRecords.get(change.entityId);
      if(current?.syncState==="CONFLICT")continue;
      if(change.data.tombstone) {
        if(!current||current.syncVersion<change.changeVersion)this.attendanceRecords.delete(change.entityId);
      } else if(change.data.attendanceSheet) {
        if(!current||(current.syncVersion<=change.changeVersion&&current.syncState!=="PENDING_DELETE"))
          this.attendanceRecords.set(change.entityId,{...change.data.attendanceSheet,syncState:"SYNCED"});
      }
    }
    await super.applyChanges(changes.filter(row=>row.entityType!=="attendance_sheet"),cursor);
  }
  async attendanceSheets() { return [...this.attendanceRecords.values()]; }
  async removeAttendanceSheet(id:string) { this.attendanceRecords.delete(id); }
  async upsertAttendanceSheet(row:LocalAttendanceSheet) { this.attendanceRecords.set(row.id,row); }
  async applyAttendanceSnapshot(rows:LocalAttendanceSheet[],complete:boolean,readable=true,excludedIds:readonly string[] = []) {
    const merged=new Map<string,LocalAttendanceSheet>(rows.map(row=>[row.id,{...row,syncState:"SYNCED" as const}]));
    if(complete&&readable)for(const row of this.attendanceRecords.values())if(!excludedIds.includes(row.id)&&(row.syncState==="PENDING"||row.syncState==="PENDING_DELETE"||row.syncState==="CONFLICT")){const server=merged.get(row.id);if(row.syncState==="PENDING_DELETE"||!server||row.syncVersion>server.syncVersion)merged.set(row.id,row);}
    this.attendanceRecords=merged;this.value={...this.value!,attendanceInitialized:complete,attendanceReadable:readable};
  }
}
class EmptyQueue implements SyncQueueStore {
  rows: SyncQueueEntry[] = [];
  async all() { return this.rows; }
  async put(entry: SyncQueueEntry) { this.rows = this.rows.map(row => row.id === entry.id ? entry : row); }
  async insert(entry: SyncQueueEntry) { this.rows.push(entry); }
  async claimDue(now: number, leaseMs: number, batchSize: number) {
    const due = this.rows.filter(row => row.state !== "BLOCKED" && row.nextAttemptAt <= now &&
      !(row.state === "IN_FLIGHT" && (row.leaseUntil ?? 0) > now)).slice(0, batchSize);
    const claimed = due.map(row => ({ ...row, state: "IN_FLIGHT" as const, leaseUntil: now + leaseMs }));
    this.rows = this.rows.map(row => claimed.find(item => item.id === row.id) ?? row);
    return claimed;
  }
  async remove(id: string) { this.rows = this.rows.filter(row => row.id !== id); }
}
function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }); }


nodeTest("report-card pull changes are stored locally as read-only snapshots", async () => {
  const store=new MemoryStore();
  store.value={deviceKey:"device-key",deviceId:"device",cursor:"cursor-1",initialized:true};
  const id="63000000-0000-4000-8000-000000000001";
  const card:LocalReportCard={reportCard:{id,enrollmentId:"61000000-0000-4000-8000-000000000001",
    academicYearId:"50000000-0000-4000-8000-000000000001",period:"T1",status:"ISSUED",
    snapshot:{student:{firstName:"Marie",lastName:"Jean"}},issuedAt:"2026-12-10T00:00:00.000Z",
    voidedAt:null,voidReason:null,syncVersion:1}};
  await store.applyReportCardSnapshot([card],true,true);
  assert.deepEqual(await store.reportCards(),[card]);
  await store.applyChanges([{entityType:"report_card",entityId:id,changeVersion:2,
    data:{reportCard:{...card.reportCard,status:"VOIDED",voidedAt:"2026-12-11T00:00:00.000Z",voidReason:"Correction",syncVersion:2}}}], "cursor-2");
  assert.equal((await store.reportCards())[0]?.reportCard.status,"VOIDED");
  assert.equal(store.value?.cursor,"cursor-2");
  await store.applyReportCardSnapshot([],true,false);
  assert.deepEqual(await store.reportCards(),[]);
});


nodeTest("report-card snapshot resumes after network interruption without replacing the active cache", async () => {
  const store=new MemoryStore();
  const oldCard:LocalReportCard={reportCard:{id:"63000000-0000-4000-8000-000000000001",enrollmentId:"61000000-0000-4000-8000-000000000001",
    academicYearId:"50000000-0000-4000-8000-000000000001",period:"T1",status:"ISSUED",snapshot:{student:{firstName:"Ancien"}},
    issuedAt:"2026-12-01T00:00:00.000Z",voidedAt:null,voidReason:null,syncVersion:1}};
  const firstCard:LocalReportCard={reportCard:{...oldCard.reportCard,id:"63000000-0000-4000-8000-000000000002",snapshot:{student:{firstName:"Premier"}}}};
  const secondCard:LocalReportCard={reportCard:{...oldCard.reportCard,id:"63000000-0000-4000-8000-000000000003",snapshot:{student:{firstName:"Deuxième"}}}};
  store.reportCardRecords.set(oldCard.reportCard.id,oldCard);
  store.value={deviceKey:"device-key",deviceId:"70000000-0000-4000-8000-000000000001",cursor:"old-cursor",initialized:true,
    academicYearsInitialized:true,catalogInitialized:true,enrollmentsInitialized:true,attendanceInitialized:true,attendanceReadable:true,
    assessmentInitialized:true,assessmentReadable:false,reportCardsInitialized:false,reportCardsReadable:true};
  const requested:string[]=[];
  let interrupt=true;
  const fetcher=async(input:RequestInfo|URL,init?:RequestInit)=>{
    const path=String(input);
    if(path==="/api/school/sync/snapshot") {
      const body=JSON.parse(String(init?.body)) as {reportCardsPageCursor?:string};
      requested.push(body.reportCardsPageCursor??"first");
      if(!body.reportCardsPageCursor)return response({reportCards:[firstCard],reportCardsReadable:true,reportCardsHasMore:true,
        reportCardsNextCursor:"page-2",reportCardsSnapshotCursor:"stable-pull-cursor"});
      if(interrupt){interrupt=false;throw new TypeError("network interrupted");}
      return response({reportCards:[secondCard],reportCardsReadable:true,reportCardsHasMore:false,
        reportCardsNextCursor:null,reportCardsSnapshotCursor:"stable-pull-cursor"});
    }
    if(path==="/api/school/sync/pull")return response({changes:[],nextCursor:"pull-after-snapshot",hasMore:false,
      enrollmentsReadable:true,attendanceReadable:true,assessmentsReadable:false,reportCardsReadable:true});
    throw new Error("Unexpected request "+path);
  };
  const client=new PwaSyncClient(store,fetcher,new SyncOutbox(new EmptyQueue()));
  await assert.rejects(()=>client.syncOnce(),error=>error instanceof SyncHttpError&&error.code==="NETWORK_UNAVAILABLE");
  assert.deepEqual([...store.reportCardRecords.keys()],[oldCard.reportCard.id]);
  assert.equal(store.value?.cursor,"old-cursor");
  assert.equal(store.reportCardStaging.has(firstCard.reportCard.id),true);
  assert.equal(store.value?.reportCardsSnapshotPageCursor,"page-2");
  await client.syncOnce();
  assert.deepEqual(new Set([...store.reportCardRecords.keys()]),new Set([firstCard.reportCard.id,secondCard.reportCard.id]));
  assert.deepEqual(requested,["first","page-2","page-2"]);
  assert.equal(store.value?.reportCardsInitialized,true);
  assert.equal(store.value?.reportCardsSnapshotInProgress,false);
  assert.equal(store.value?.cursor,"pull-after-snapshot");
});

nodeTest("PWA local storage is isolated by organization and membership", () => {
  const organizationA = "10000000-0000-4000-8000-000000000001";
  const organizationB = "10000000-0000-4000-8000-000000000002";
  const membershipA = "20000000-0000-4000-8000-000000000001";
  const membershipB = "20000000-0000-4000-8000-000000000002";
  assert.notEqual(syncDatabaseNameFor(organizationA, membershipA), syncDatabaseNameFor(organizationA, membershipB));
  assert.notEqual(syncDatabaseNameFor(organizationA, membershipA), syncDatabaseNameFor(organizationB, membershipA));
  assert.throws(() => syncDatabaseNameFor("invalid", membershipA), /identité/i);
});

nodeTest("remembered offline sync scope is validated and can be cleared", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, value); },
    removeItem(key: string) { values.delete(key); },
  };
  const organizationId = "10000000-0000-4000-8000-000000000001";
  const membershipId = "20000000-0000-4000-8000-000000000001";
  rememberSyncScope(storage, organizationId, membershipId);
  assert.deepEqual(readRememberedSyncScope(storage), { organizationId, membershipId });
  values.set("klarysmart.sync.scope.v1", JSON.stringify({ organizationId: "not-a-uuid", membershipId }));
  assert.equal(readRememberedSyncScope(storage), null);
  clearRememberedSyncScope(storage);
  assert.equal(readRememberedSyncScope(storage), null);
});

nodeTest("PWA sync registers device, applies encrypted-store snapshot and resumes Pull", async () => {
  const store = new MemoryStore(), calls: Array<{ url: string; init?: RequestInit }> = [];
  let pullCount = 0;
  const timestamp = "2026-07-01T00:00:00.000Z";
  const schoolClass: LocalSchoolClass = {id:"51000000-0000-4000-8000-000000000001",academicYearId:"50000000-0000-4000-8000-000000000001",campusId:null,name:"6e A",code:"6A",educationStage:"SECONDARY",gradeLevel:"6",capacity:30,syncVersion:1,createdAt:timestamp,updatedAt:timestamp};
  const subject: LocalSubject = {id:"52000000-0000-4000-8000-000000000001",code:"MATH",name:"Mathématiques",syncVersion:1,createdAt:timestamp,updatedAt:timestamp};
  const classSubject: LocalClassSubject = {schoolClassId:schoolClass.id,academicYearId:schoolClass.academicYearId,subjectId:subject.id,syncVersion:1,createdAt:timestamp,updatedAt:timestamp};
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    if (url.endsWith("/devices")) return response({ device: { id: "70000000-0000-4000-8000-000000000001" } }, 201);
    if (url.endsWith("/snapshot")) return response({ students: [student], campuses: [], academicYears: [], classes: [schoolClass], subjects: [subject], classSubjects: [classSubject], enrollments: [], enrollmentsComplete: true, cursor: "snapshot-cursor", complete: true, catalogComplete: true });
    if (url.endsWith("/push")) return response({ accepted: 1, operations: [] }, 202);
    if (url.endsWith("/pull")) {
      pullCount++;
      return response({ changes: [{ entityType: "student", entityId: student.id, changeVersion: 2,
        data: { student: { ...student, firstName: "Marie-Claire", syncVersion: 2 } } }],
        nextCursor: "pull-cursor", hasMore: false });
    }
    throw new Error("Unexpected endpoint " + url);
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()), () => "70000000-0000-4000-8000-000000000099");
  const summary = await client.syncOnce();
  assert.equal(summary.snapshotApplied, true);
  assert.equal(summary.pulled, 1);
  assert.equal(pullCount, 1);
  assert.equal(store.value?.deviceId, "70000000-0000-4000-8000-000000000001");
  assert.equal(store.value?.cursor, "pull-cursor");
  assert.equal(store.value?.initialized, true);
  assert.equal((await store.students())[0].firstName, "Marie-Claire");
  const localCatalog = await client.localSchoolCatalog();
  assert.deepEqual(localCatalog.classes, [schoolClass]);
  assert.deepEqual(localCatalog.subjects, [subject]);
  assert.deepEqual(localCatalog.classSubjects, [classSubject]);
  assert.equal(store.value?.catalogInitialized, true);
  assert.ok(calls.every(call => call.init?.credentials === "same-origin" && call.init?.cache === "no-store"));
  assert.deepEqual(calls.map(call => call.url.split("/").pop()), ["devices", "snapshot", "pull"]);
});

nodeTest("PWA sync applies enrollment snapshot and encrypted local enrollment reads", async () => {
  const store = new MemoryStore();
  const enrollment: LocalEnrollment = {
    id: "53000000-0000-4000-8000-000000000001",
    studentId: student.id,
    academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001",
    status: "ACTIVE",
    syncVersion: 1,
    enrolledAt: "2026-08-01T00:00:00.000Z",
    withdrawnAt: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
  };
  const fetcher = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/devices")) return response({ device: { id: "70000000-0000-4000-8000-000000000001" } }, 201);
    if (url.endsWith("/snapshot")) return response({
      students: [student], campuses: [], academicYears: [], classes: [], subjects: [],
      classSubjects: [], enrollments: [enrollment], enrollmentsComplete: true, cursor: "enrollment-snapshot",
      complete: true, catalogComplete: true,
    });
    if (url.endsWith("/push")) return response({ accepted: 0, operations: [] }, 202);
    if (url.endsWith("/pull")) return response({ changes: [], nextCursor: "enrollment-pull", hasMore: false });
    throw new Error("Unexpected endpoint " + url);
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()),
    () => "70000000-0000-4000-8000-000000000099");
  await client.syncOnce();
  assert.deepEqual(await client.localEnrollments(), [{ ...enrollment, syncState: "SYNCED" }]);
});

nodeTest("PWA resolves a blocked enrollment by replacing it with the server snapshot", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099", deviceId: "70000000-0000-4000-8000-000000000001",
    cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const id = "53000000-0000-4000-8000-000000000001";
  store.enrollmentRecords.set(id, { id, studentId: student.id, academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "WITHDRAWN", syncVersion: 2,
    enrolledAt: "2026-08-01T00:00:00.000Z", withdrawnAt: "2026-12-22T00:00:00.000Z",
    createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-12-22T00:00:00.000Z", syncState: "CONFLICT" });
  const otherPendingId = "53000000-0000-4000-8000-000000000002";
  store.enrollmentRecords.set(otherPendingId, { id: otherPendingId, studentId: student.id, academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 1,
    enrolledAt: "2026-08-01T00:00:00.000Z", withdrawnAt: null, createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z", syncState: "PENDING" });
  const queue = new EmptyQueue();
  const outbox = new SyncOutbox(queue, Date.now, () => "a0000000-0000-4000-8000-000000000001");
  await outbox.enqueue({ idempotencyKey: "a0000000-0000-4000-8000-000000000002",
    aggregateType: "student_enrollment", aggregateId: id, operationKind: "UPDATE", sequence: 2,
    baseVersion: 1, payload: { status: "WITHDRAWN" } });
  queue.rows[0].state = "BLOCKED";
  const serverEnrollment: LocalEnrollment = { id, studentId: student.id, academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 1,
    enrolledAt: "2026-08-01T00:00:00.000Z", withdrawnAt: null,
    createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z" };
  const fetcher = async (input: RequestInfo | URL) => {
    assert.ok(String(input).endsWith("/snapshot"));
    return response({ enrollments: [serverEnrollment], enrollmentsComplete: true });
  };
  const client = new PwaSyncClient(store, fetcher, outbox);
  const rows = await client.resolveEnrollmentConflict(id);
  assert.equal(queue.rows.length, 0);
  assert.equal(rows.length, 2);
  const resolved = rows.find(row => row.id === id);
  const preserved = rows.find(row => row.id === otherPendingId);
  assert.equal(resolved?.status, "ACTIVE");
  assert.equal(resolved?.syncVersion, 1);
  assert.equal(resolved?.syncState, "SYNCED");
  assert.equal(preserved?.syncState, "PENDING");
});

nodeTest("PWA queues enrollment creation and withdrawal offline with ordered versions", async () => {
  const store = new MemoryStore();
  const timestamp = "2026-08-01T00:00:00.000Z";
  const year: LocalAcademicYear = { id: "50000000-0000-4000-8000-000000000001", name: "2026-2027", startsOn: "2026-08-01", endsOn: "2027-06-30", status: "ACTIVE", syncVersion: 1, createdAt: timestamp, updatedAt: timestamp };
  const schoolClass: LocalSchoolClass = { id: "51000000-0000-4000-8000-000000000001", academicYearId: year.id, campusId: null, name: "6e A", code: "6A", educationStage: "SECONDARY", gradeLevel: "6", capacity: 30, syncVersion: 1, createdAt: timestamp, updatedAt: timestamp };
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099", deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  store.records.set(student.id, student); store.academicYearRecords.set(year.id, year); store.classRecords.set(schoolClass.id, schoolClass);
  const queue = new EmptyQueue();
  const queueIds = ["a0000000-0000-4000-8000-000000000001", "a0000000-0000-4000-8000-000000000002"];
  const outbox = new SyncOutbox(queue, Date.now, () => queueIds.shift()!);
  const clientIds = ["b0000000-0000-4000-8000-000000000001", "b0000000-0000-4000-8000-000000000002", "b0000000-0000-4000-8000-000000000003"];
  const client = new PwaSyncClient(store, async () => { throw new Error("No network expected"); }, outbox, () => clientIds.shift()!);
  const created = await client.enqueueEnrollmentCreate(student.id, schoolClass.id);
  assert.equal(created.syncVersion, 1); assert.equal(created.syncState, "PENDING");
  const withdrawn = await client.enqueueEnrollmentWithdrawal(created.id);
  assert.equal(withdrawn.status, "WITHDRAWN"); assert.equal(withdrawn.syncVersion, 2);
  await assert.rejects(client.enqueueEnrollmentCreate(student.id, schoolClass.id), /ACTIVE_ENROLLMENT_ALREADY_EXISTS_LOCALLY/);
  assert.equal(queue.rows.length, 2);
  assert.deepEqual(queue.rows.map(row => [row.aggregateType,row.operationKind,row.sequence,row.baseVersion]), [
    ["student_enrollment","CREATE",1,0],["student_enrollment","UPDATE",2,1],
  ]);
  assert.deepEqual(queue.rows.map(row => row.payload), [
    {studentId:student.id,schoolClassId:schoolClass.id},{status:"WITHDRAWN"},
  ]);
  assert.equal((await client.localEnrollments())[0].syncState, "PENDING");
});

nodeTest("PWA sync purges cached enrollment data after read permission revocation", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true,
    academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  store.enrollmentRecords.set("53000000-0000-4000-8000-000000000001", {
    id: "53000000-0000-4000-8000-000000000001", studentId: student.id,
    academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 1,
    enrolledAt: "2026-08-01T00:00:00.000Z", withdrawnAt: null,
    createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z",
  });
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/push")) return response({ accepted: 0, operations: [] }, 202);
    if (String(input).endsWith("/pull")) return response({
      changes: [], nextCursor: "cursor-1", hasMore: false, enrollmentsReadable: false,
    });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()));
  await client.syncOnce();
  assert.deepEqual(await client.localEnrollments(), []);
  assert.equal(store.value?.enrollmentsInitialized, false);
});

nodeTest("PWA sync retries a permission-gated enrollment snapshot without moving the main cursor", async () => {
  const store = new MemoryStore();
  const enrollment: LocalEnrollment = {
    id: "53000000-0000-4000-8000-000000000001", studentId: student.id,
    academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 1,
    enrolledAt: "2026-08-01T00:00:00.000Z", withdrawnAt: null,
    createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z",
  };
  const calls: string[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push(url);
    if (url.endsWith("/devices")) return response({ device: { id: "70000000-0000-4000-8000-000000000001" } }, 201);
    if (url.endsWith("/snapshot")) {
      const body = JSON.parse(String(init?.body)) as { enrollmentsOnly?: boolean };
      if (body.enrollmentsOnly) return response({ enrollments: [enrollment], enrollmentsComplete: true });
      return response({ students: [student], campuses: [], academicYears: [], classes: [], subjects: [],
        classSubjects: [], enrollments: [], enrollmentsComplete: false, cursor: "initial-high-water",
        complete: true, catalogComplete: true });
    }
    if (url.endsWith("/push")) return response({ accepted: 0, operations: [] }, 202);
    if (url.endsWith("/pull")) return response({ changes: [], nextCursor: "pull-cursor", hasMore: false });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()),
    () => "70000000-0000-4000-8000-000000000099");
  await client.syncOnce();
  assert.equal(store.value?.enrollmentsInitialized, false);
  assert.equal(store.value?.cursor, "pull-cursor");
  await client.syncOnce();
  assert.equal(store.value?.enrollmentsInitialized, true);
  assert.deepEqual(await client.localEnrollments(), [{ ...enrollment, syncState: "SYNCED" }]);
  assert.equal(calls.filter(url => url.endsWith("/snapshot")).length, 2);
});

nodeTest("PWA replaces provisional enrollment fields with server-confirmed values", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099", deviceId: "70000000-0000-4000-8000-000000000001",
    cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const id = "53000000-0000-4000-8000-000000000001";
  store.enrollmentRecords.set(id, { id, studentId: student.id, academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 1,
    enrolledAt: "2026-08-01T10:00:00.000Z", withdrawnAt: null, createdAt: "2026-08-01T10:00:00.000Z",
    updatedAt: "2026-08-01T10:00:00.000Z", syncState: "PENDING" });
  const serverEnrollment: LocalEnrollment = { id, studentId: student.id, academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 1,
    enrolledAt: "2026-08-01T10:00:02.000Z", withdrawnAt: null, createdAt: "2026-08-01T10:00:02.000Z",
    updatedAt: "2026-08-01T10:00:02.000Z" };
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/push")) return response({ accepted: 0, operations: [] }, 202);
    if (String(input).endsWith("/pull")) return response({ changes: [{ entityType: "student_enrollment",
      entityId: id, changeVersion: 1, data: { enrollment: serverEnrollment } }],
      nextCursor: "cursor-1", hasMore: false, enrollmentsReadable: true });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()));
  await client.syncOnce();
  const local = (await client.localEnrollments())[0];
  assert.equal(local.syncState, "SYNCED");
  assert.equal(local.enrolledAt, serverEnrollment.enrolledAt);
});

nodeTest("PWA sync applies enrollment changes by version and tombstone", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true,
    academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const enrollment: LocalEnrollment = {
    id: "53000000-0000-4000-8000-000000000001", studentId: student.id,
    academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 2,
    enrolledAt: "2026-08-01T00:00:00.000Z", withdrawnAt: null,
    createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-02T00:00:00.000Z",
  };
  store.enrollmentRecords.set(enrollment.id, enrollment);
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/push")) return response({ accepted: 0, operations: [] }, 202);
    if (String(input).endsWith("/pull")) return response({ changes: [{
      entityType: "student_enrollment", entityId: enrollment.id, changeVersion: 3,
      data: { enrollment: { ...enrollment, status: "WITHDRAWN", syncVersion: 3,
        withdrawnAt: "2026-08-03T00:00:00.000Z", updatedAt: "2026-08-03T00:00:00.000Z" } },
    }], nextCursor: "cursor-1", hasMore: false });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()));
  await client.syncOnce();
  assert.equal((await client.localEnrollments())[0].status, "WITHDRAWN");
  assert.equal((await client.localEnrollments())[0].syncVersion, 3);
});

nodeTest("PWA sync applies tombstones and persists each page cursor before requesting the next", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  store.records.set(student.id, student);
  const seenCursors: unknown[] = [];
  let page = 0;
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/push")) return response({ accepted: 0, operations: [] }, 202);
    if (String(input).endsWith("/pull")) {
      const body = JSON.parse(String(init?.body)) as { cursor: string };
      seenCursors.push(body.cursor); page++;
      if (page === 1) return response({ changes: [{ entityType: "student", entityId: student.id, changeVersion: 2,
        data: { tombstone: { id: student.id, version: 2, deletedAt: "2026-12-11T00:00:00.000Z" } } }],
        nextCursor: "cursor-1", hasMore: true });
      return response({ changes: [], nextCursor: "cursor-2", hasMore: false });
    }
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()));
  const summary = await client.syncOnce();
  assert.equal(summary.pulled, 1);
  assert.equal(summary.pages, 2);
  assert.equal(summary.hasMore, false);
  assert.deepEqual(seenCursors, ["cursor-0", "cursor-1"]);
  assert.equal((await store.students()).length, 0);
  assert.equal(store.value?.cursor, "cursor-2");
});

nodeTest("PWA sync refuses an incomplete or oversized initial snapshot", async () => {
  const store = new MemoryStore();
  const fetcher = async (input: RequestInfo | URL) => String(input).endsWith("/devices")
    ? response({ device: { id: "70000000-0000-4000-8000-000000000001" } }, 201)
    : response({ students: [student], cursor: "x", complete: false });
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()),
    () => "70000000-0000-4000-8000-000000000099");
  await assert.rejects(() => client.syncOnce(), /Snapshot initial incomplet/);
  assert.equal(store.value?.initialized, false);
});


nodeTest("student create mutations are stored in the outbox and update the local replica", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "snapshot-cursor", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const queue = new EmptyQueue();
  const client = new PwaSyncClient(store, async () => response({}), new SyncOutbox(queue), 
    () => "70000000-0000-4000-8000-000000000088");
  await client.enqueueStudentMutation(student, "CREATE");
  assert.equal(queue.rows.length, 1);
  assert.equal(queue.rows[0].aggregateType, "student");
  assert.equal(queue.rows[0].aggregateId, student.id);
  assert.equal(queue.rows[0].operationKind, "CREATE");
  assert.equal(queue.rows[0].sequence, 1);
  assert.equal(queue.rows[0].baseVersion, 0);
  assert.deepEqual(queue.rows[0].payload, {
    studentCode: student.studentCode, firstName: student.firstName, lastName: student.lastName,
    dateOfBirth: student.dateOfBirth, campusId: student.campusId,
  });
  assert.deepEqual(await client.localStudents(), [student]);
  assert.equal(await client.isInitialized(), true);
});

nodeTest("student creation rejects a duplicate student identification code locally", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "snapshot-cursor", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  store.records.set(student.id, { ...student, studentCode: "KLS-23456789" });
  const queue = new EmptyQueue();
  const client = new PwaSyncClient(store, async () => response({}), new SyncOutbox(queue),
    () => "70000000-0000-4000-8000-000000000088");
  const duplicate = { ...student, id: "60000000-0000-4000-8000-000000000002",
    studentCode: "KLS-23456789", syncVersion: 1 };
  await assert.rejects(() => client.enqueueStudentMutation(duplicate, "CREATE"),
    /collision de code d’identification/i);
  assert.equal(queue.rows.length, 0);
  assert.equal((await client.localStudents()).length, 1);
});

nodeTest("student updates keep their own admission number without treating the same record as a duplicate", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "snapshot-cursor", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  store.records.set(student.id, student);
  const queue = new EmptyQueue();
  const client = new PwaSyncClient(store, async () => response({}), new SyncOutbox(queue));
  await client.enqueueStudentMutation({ ...student, firstName: "Marie-Claire", syncVersion: 2 }, "UPDATE");
  assert.equal(queue.rows.length, 1);
  assert.equal(queue.rows[0].operationKind, "UPDATE");
  assert.equal((await client.localStudents())[0].firstName, "Marie-Claire");
  assert.deepEqual(await client.localEnrollments(), []);
});
nodeTest("student deletion is queued durably and removed from the local replica", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "snapshot-cursor", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  store.records.set(student.id, student);
  const queue = new EmptyQueue();
  const client = new PwaSyncClient(store, async () => response({}), new SyncOutbox(queue),
    () => "70000000-0000-4000-8000-000000000088");
  await client.enqueueStudentDeletion(student);
  assert.equal(queue.rows.length, 1);
  assert.equal(queue.rows[0].operationKind, "DELETE");
  assert.equal(queue.rows[0].sequence, 2);
  assert.equal(queue.rows[0].baseVersion, 1);
  assert.deepEqual(queue.rows[0].payload, {});
  assert.deepEqual(await client.localStudents(), []);
});

nodeTest("PENDING server operation stays in the local outbox until completion", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const queue = new EmptyQueue();
  let now = 1_000_000;
  let pushCount = 0;
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/push")) {
      pushCount++;
      const status = pushCount === 1 ? "PENDING" : "COMPLETED";
      return response({ accepted: 1, operations: [{ idempotencyKey: "70000000-0000-4000-8000-000000000088", status }] }, 202);
    }
    if (String(input).endsWith("/pull")) {
      return pushCount === 1
        ? response({ changes: [], nextCursor: "cursor-1", hasMore: false })
        : response({ changes: [{ entityType: "student", entityId: student.id, changeVersion: 1,
            data: { student } }], nextCursor: "cursor-2", hasMore: false });
    }
    throw new Error("Unexpected endpoint");
  };
  const outbox = new SyncOutbox(queue, () => now);
  const client = new PwaSyncClient(store, fetcher, outbox, () => "70000000-0000-4000-8000-000000000088");
  await client.enqueueStudentMutation(student, "CREATE");
  const pending = await client.syncOnce();
  assert.equal(pending.retried, 1);
  assert.equal(pending.pushed, 0);
  assert.equal(queue.rows.length, 1);
  assert.equal(queue.rows[0].state, "PENDING");
  assert.equal(queue.rows[0].lastError, "SERVER_OPERATION_PENDING");
  assert.equal((await client.localStudents())[0].id, student.id);

  now += 1_000;
  const completed = await client.syncOnce();
  assert.equal(completed.pushed, 1);
  assert.equal(completed.serverPending, 0);
  assert.equal(queue.rows.length, 0);
  assert.equal((await client.localStudents())[0].studentCode, student.studentCode);
});

nodeTest("FAILED server operation blocks but preserves the local outbox and student", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const queue = new EmptyQueue();
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/push")) return response({ accepted: 1, operations: [
      { idempotencyKey: "70000000-0000-4000-8000-000000000088", status: "FAILED" },
    ] }, 202);
    if (String(input).endsWith("/pull")) return response({ changes: [], nextCursor: "cursor-1", hasMore: false });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(queue),
    () => "70000000-0000-4000-8000-000000000088");
  await client.enqueueStudentMutation(student, "CREATE");
  const result = await client.syncOnce();
  assert.equal(result.blocked, 1);
  assert.equal(queue.rows.length, 1);
  assert.equal(queue.rows[0].state, "BLOCKED");
  assert.equal(queue.rows[0].lastError, "SERVER_OPERATION_FAILED");
  assert.equal((await client.localStudents())[0].id, student.id);
});

nodeTest("accepted Push stays pending until the worker change is observed by Pull", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const queue = new EmptyQueue();
  let pullCount = 0;
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/push")) return response({ accepted: 1, operations: [{ idempotencyKey: "70000000-0000-4000-8000-000000000088", status: "COMPLETED" }] }, 202);
    if (String(input).endsWith("/pull")) {
      pullCount++;
      return pullCount === 1
        ? response({ changes: [], nextCursor: "cursor-1", hasMore: false })
        : response({ changes: [{ entityType: "student", entityId: student.id, changeVersion: 1,
            data: { student } }], nextCursor: "cursor-2", hasMore: false });
    }
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(queue), () => "70000000-0000-4000-8000-000000000088");
  await client.enqueueStudentMutation(student, "CREATE");
  const first = await client.syncOnce();
  assert.equal(first.pushed, 1);
  assert.equal(first.serverPending, 1);
  const second = await client.syncOnce();
  assert.equal(second.serverPending, 0);
  assert.equal(second.pulled, 1);
});

nodeTest("accepted Push acknowledgement survives a failed Pull request", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: "70000000-0000-4000-8000-000000000001", cursor: "cursor-0", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  const queue = new EmptyQueue();
  let failPull = true;
  const originalNetworkError = new TypeError("network interrupted");
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/push")) return response({ accepted: 1, operations: [{ idempotencyKey: "70000000-0000-4000-8000-000000000088", status: "COMPLETED" }] }, 202);
    if (String(input).endsWith("/pull")) {
      if (failPull) throw originalNetworkError;
      return response({ changes: [{ entityType: "student", entityId: student.id, changeVersion: 1,
        data: { student } }], nextCursor: "cursor-2", hasMore: false });
    }
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(queue), () => "70000000-0000-4000-8000-000000000088");
  await client.enqueueStudentMutation(student, "CREATE");
  await assert.rejects(() => client.syncOnce(), (error: unknown) =>
    error instanceof SyncHttpError &&
    error.status === 0 &&
    error.code === "NETWORK_UNAVAILABLE" &&
    error.originalError === originalNetworkError &&
    typeof error.requestPath === "string" &&
    error.requestPath.endsWith("/pull"));
  assert.equal(store.value?.awaiting?.length, 1);
  failPull = false;
  const resumed = await client.syncOnce();
  assert.equal(resumed.serverPending, 0);
});

nodeTest("student mutations are rejected until the first complete snapshot exists", async () => {
  const store = new MemoryStore();
  store.value = { deviceKey: "70000000-0000-4000-8000-000000000099",
    deviceId: null, cursor: null, initialized: false };
  const client = new PwaSyncClient(store, async () => response({}), new SyncOutbox(new EmptyQueue()));
  await assert.rejects(() => client.enqueueStudentMutation(student, "CREATE"), /SYNC_INITIAL_SNAPSHOT_REQUIRED/);
  assert.equal(await client.isInitialized(), false);
  assert.equal((await client.localStudents()).length, 0);
});

nodeTest("PWA sync retries after another tab releases the shared Web Lock", async () => {
  let lockRequests = 0;
  let syncCalls = 0;
  const lockManager = {
    async request(_name: string, _options: unknown, callback: (lock: Lock | null) => Promise<void>) {
      lockRequests++;
      if (lockRequests === 1) return callback(null);
      return callback({ name: "klarysmart-sync-test", mode: "exclusive" } as Lock);
    },
  } as unknown as LockManager;
  const listeners = new Map<string, EventListener>();
  const target = {
    addEventListener(type: string, listener: EventListener) { listeners.set(type, listener); },
    removeEventListener(type: string) { listeners.delete(type); },
  };
  const client = {
    async syncOnce() {
      syncCalls++;
      return { registered: true, snapshotApplied: false, pushed: 0, blocked: 0, retried: 0, pulled: 0, pages: 0, hasMore: false, serverPending: 0 };
    },
  } as unknown as PwaSyncClient;
  const stop = startPwaSync(client, target, undefined, undefined, "klarysmart-sync-test", lockManager, 5);
  await new Promise(resolve => setTimeout(resolve, 35));
  stop();
  assert.ok(lockRequests >= 2, "a missed lock must schedule another attempt");
  assert.equal(syncCalls, 1, "sync runs after the lock becomes available");
});


nodeTest("PWA sync starts immediately and reports a successful first cycle", async () => {
  let syncCalls = 0;
  let results = 0;
  const target = {
    addEventListener() {},
    removeEventListener() {},
  };
  const client = {
    async syncOnce() {
      syncCalls++;
      return { registered: true, snapshotApplied: true, pushed: 0, blocked: 0, retried: 0,
        pulled: 0, pages: 0, hasMore: false, serverPending: 0 };
    },
  } as unknown as PwaSyncClient;
  const stop = startPwaSync(client, target, () => { results++; });
  await new Promise(resolve => setTimeout(resolve, 0));
  stop();
  assert.equal(syncCalls, 1, "the first sync cycle must start without waiting for a browser event");
  assert.equal(results, 1, "the first sync result must be reported");
});

nodeTest("PWA sync forwards an initial network failure to its error callback", async () => {
  let reported: unknown;
  const target = {
    addEventListener() {},
    removeEventListener() {},
  };
  const client = {
    async syncOnce() {
      throw new SyncHttpError(0, "NETWORK_UNAVAILABLE");
    },
  } as unknown as PwaSyncClient;
  const stop = startPwaSync(client, target, undefined, error => { reported = error; });
  await new Promise(resolve => setTimeout(resolve, 0));
  stop();
  assert.ok(reported instanceof SyncHttpError);
  assert.equal((reported as SyncHttpError).status, 0);
  assert.equal((reported as SyncHttpError).code, "NETWORK_UNAVAILABLE");
});


nodeTest("PWA sync automatically retries transient network failures with backoff", async () => {
  let syncCalls = 0;
  let successes = 0;
  const target = { addEventListener() {}, removeEventListener() {} };
  const client = {
    async syncOnce() {
      syncCalls++;
      if (syncCalls === 1) throw new SyncHttpError(0, "NETWORK_UNAVAILABLE");
      return { registered: true, snapshotApplied: false, pushed: 0, blocked: 0, retried: 0,
        pulled: 0, pages: 0, hasMore: false, serverPending: 0 };
    },
  } as unknown as PwaSyncClient;
  const stop = startPwaSync(client, target, () => { successes++; }, undefined, undefined, undefined, 5, 5, 20);
  await new Promise(resolve => setTimeout(resolve, 35));
  stop();
  assert.ok(syncCalls >= 2, "a transient network failure must schedule another sync attempt");
  assert.equal(successes, 1, "the retry must complete successfully");
});

nodeTest("PWA sync does not automatically retry authentication or permanent client errors", async () => {
  let syncCalls = 0;
  const target = { addEventListener() {}, removeEventListener() {} };
  const client = {
    async syncOnce() {
      syncCalls++;
      throw new SyncHttpError(401, "AUTH_REQUIRED");
    },
  } as unknown as PwaSyncClient;
  const stop = startPwaSync(client, target, undefined, undefined, undefined, undefined, 5, 5, 20);
  await new Promise(resolve => setTimeout(resolve, 30));
  stop();
  assert.equal(syncCalls, 1, "authentication failures must wait for re-authentication, not loop");
});

nodeTest("PWA sync applies campus snapshot and campus Pull changes without disturbing students", async () => {
  const store = new MemoryStore();
  const campus: LocalCampus = { id: "20000000-0000-4000-8000-000000000001", name: "Campus Central", code: "CENTRAL",
    syncVersion: 1, createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z" };
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/devices")) return response({ device: { id: "70000000-0000-4000-8000-000000000001" } }, 201);
    if (String(input).endsWith("/snapshot")) return response({ students: [student], campuses: [campus], academicYears: [], classes: [], subjects: [], classSubjects: [], enrollments: [], enrollmentsComplete: true, cursor: "snapshot-campus", complete: true, catalogComplete: true });
    if (String(input).endsWith("/pull")) return response({ changes: [{ entityType: "campus", entityId: campus.id, changeVersion: 2,
      data: { campus: { ...campus, name: "Campus Nord", syncVersion: 2, updatedAt: "2026-12-09T00:00:00.000Z" } } }],
      nextCursor: "campus-pull", hasMore: false });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()),
    () => "70000000-0000-4000-8000-000000000099");
  const summary = await client.syncOnce();
  assert.equal(summary.snapshotApplied, true);
  assert.deepEqual(await client.localStudents(), [student]);
  assert.equal((await store.campuses())[0].name, "Campus Nord");
  assert.equal((await store.campuses())[0].syncVersion, 2);
  assert.equal(store.value?.cursor, "campus-pull");
});

nodeTest("PWA sync applies campus tombstones without changing student records", async () => {
  const store = new MemoryStore();
  const campus: LocalCampus = { id: "20000000-0000-4000-8000-000000000001", name: "Campus Central", code: "CENTRAL",
    syncVersion: 1, createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z" };
  store.records.set(student.id, student);
  store.campusRecords.set(campus.id, campus);
  store.value = { deviceKey: "device-key", deviceId: "70000000-0000-4000-8000-000000000001", cursor: "before-delete", initialized: true, academicYearsInitialized: true, catalogInitialized: true, enrollmentsInitialized: true };
  await store.applyChanges([{ entityType: "campus", entityId: campus.id, changeVersion: 2,
    data: { tombstone: { id: campus.id, version: 2, deletedAt: "2026-12-19T12:00:00.000Z" } } }], "after-delete");
  assert.deepEqual(await store.campuses(), []);
  assert.deepEqual(await store.students(), [student]);
  assert.equal(store.value?.cursor, "after-delete");
});

nodeTest("confirmed campus deletion removes only that encrypted replica record", async () => {
  const store = new MemoryStore();
  const campus: LocalCampus = { id: "20000000-0000-4000-8000-000000000001", name: "Campus Central", code: "CENTRAL",
    syncVersion: 1, createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z" };
  store.campusRecords.set(campus.id, campus);
  store.records.set(student.id, student);
  const client = new PwaSyncClient(store, async () => response({}), new SyncOutbox(new EmptyQueue()),
    () => "70000000-0000-4000-8000-000000000099");
  await client.removeLocalCampus(campus.id);
  assert.deepEqual(await client.localCampuses(), []);
  assert.deepEqual(await client.localStudents(), [student]);
});


nodeTest("PWA sync stores academic-year snapshot and applies journal updates and tombstones", async () => {
  const store = new MemoryStore();
  const year: LocalAcademicYear = { id: "50000000-0000-4000-8000-000000000001", name: "2026-2027",
    startsOn: "2026-08-01T00:00:00.000Z", endsOn: "2027-06-30T00:00:00.000Z", status: "PLANNED",
    syncVersion: 1, createdAt: "2026-07-01T00:00:00.000Z", updatedAt: "2026-07-01T00:00:00.000Z" };
  const fetcher = async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/devices")) return response({ device: { id: "70000000-0000-4000-8000-000000000001" } }, 201);
    if (String(input).endsWith("/snapshot")) return response({ students: [student], campuses: [], academicYears: [year], classes: [], subjects: [], classSubjects: [], enrollments: [], enrollmentsComplete: true, cursor: "snapshot-year", complete: true, catalogComplete: true });
    if (String(input).endsWith("/pull")) return response({ changes: [
      { entityType: "academic_year", entityId: year.id, changeVersion: 2,
        data: { academicYear: { ...year, status: "ACTIVE", syncVersion: 2, updatedAt: "2026-08-01T00:00:00.000Z" } },
        },
    ], nextCursor: "year-pull", hasMore: false });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()),
    () => "70000000-0000-4000-8000-000000000099");
  const summary = await client.syncOnce();
  assert.equal(summary.snapshotApplied, true);
  assert.equal((await client.localAcademicYears())[0].status, "ACTIVE");
  assert.equal((await client.localAcademicYears())[0].syncVersion, 2);
  assert.deepEqual(await client.localStudents(), [student]);
  assert.equal(store.value?.cursor, "year-pull");
  await store.applyChanges([{ entityType: "academic_year", entityId: year.id, changeVersion: 3,
    data: { tombstone: { id: year.id, version: 3, deletedAt: "2026-12-20T12:00:00.000Z" } } }], "year-delete");
  assert.deepEqual(await client.localAcademicYears(), []);
  assert.deepEqual(await client.localStudents(), [student]);
  assert.equal(store.value?.cursor, "year-delete");
});


nodeTest("existing initialized clients refresh only academic years without resetting their cursor or student cache", async () => {
  const store = new MemoryStore();
  const year: LocalAcademicYear = { id: "50000000-0000-4000-8000-000000000002", name: "2025-2026",
    startsOn: "2025-08-01T00:00:00.000Z", endsOn: "2026-06-30T00:00:00.000Z", status: "CLOSED",
    syncVersion: 3, createdAt: "2025-07-01T00:00:00.000Z", updatedAt: "2026-06-30T00:00:00.000Z" };
  store.value = { deviceKey: "device-key", deviceId: "70000000-0000-4000-8000-000000000001",
    cursor: "existing-cursor", initialized: true };
  store.records.set(student.id, student);
  const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    calls.push({ url, body });
    if (url.endsWith("/snapshot")) return response({ students: [], campuses: [], academicYears: [year], cursor: "ignored-snapshot-cursor", complete: true });
    if (url.endsWith("/pull")) return response({ changes: [], nextCursor: "after-existing-cursor", hasMore: false });
    throw new Error("Unexpected endpoint");
  };
  const client = new PwaSyncClient(store, fetcher, new SyncOutbox(new EmptyQueue()));
  await client.syncOnce();
  assert.equal(calls[0].url.endsWith("/snapshot"), true);
  assert.equal(calls[0].body?.academicYearsOnly, true);
  assert.equal((await client.localAcademicYears())[0].id, year.id);
  assert.deepEqual(await client.localStudents(), [student]);
  assert.equal(store.value?.cursor, "after-existing-cursor");
  assert.equal(store.value?.academicYearsInitialized, true);
});

nodeTest("offline assessment grade edits are validated and queued as versioned aggregate operations", async () => {
  const store=new MemoryStore();
  const assessmentId="61000000-0000-4000-8000-000000000001";
  const enrollmentId="53000000-0000-4000-8000-000000000001";
  store.value={deviceKey:"device-key",deviceId:"70000000-0000-4000-8000-000000000001",cursor:"cursor",initialized:true,
    academicYearsInitialized:true,catalogInitialized:true,enrollmentsInitialized:true,assessmentInitialized:true,assessmentReadable:true};
  store.enrollmentRecords.set(enrollmentId,{id:enrollmentId,studentId:student.id,academicYearId:"50000000-0000-4000-8000-000000000001",
    schoolClassId:"51000000-0000-4000-8000-000000000001",status:"ACTIVE",syncVersion:1,enrolledAt:"2026-08-01T00:00:00.000Z",
    withdrawnAt:null,createdAt:"2026-08-01T00:00:00.000Z",updatedAt:"2026-08-01T00:00:00.000Z",syncState:"SYNCED"});
  const assessment:LocalAssessment={assessment:{id:assessmentId,schoolClassId:"51000000-0000-4000-8000-000000000001",
    academicYearId:"50000000-0000-4000-8000-000000000001",subjectId:"52000000-0000-4000-8000-000000000001",
    title:"Contrôle",assessmentType:"TEST",period:"T1",heldOn:"2026-12-10",maxPoints:"20.00",coefficient:"1.00",
    status:"DRAFT",publishedAt:null,syncVersion:3,createdAt:"2026-12-01T00:00:00.000Z",updatedAt:"2026-12-10T00:00:00.000Z"},grades:[],syncState:"SYNCED"};
  store.assessmentRecords.set(assessmentId,assessment);
  const queue=new EmptyQueue();
  const client=new PwaSyncClient(store,async()=>response({}),new SyncOutbox(queue),()=>"80000000-0000-4000-8000-000000000001");
  const updated=await client.enqueueAssessmentGrades(assessmentId,[{enrollmentId,points:18,comment:"Très bien"}]);
  assert.equal(updated.assessment.syncVersion,4);
  assert.equal(updated.syncState,"PENDING");
  assert.equal(queue.rows.length,1);
  assert.equal(queue.rows[0].aggregateType,"assessment");
  assert.equal(queue.rows[0].sequence,4);
  assert.equal(queue.rows[0].baseVersion,3);
  assert.deepEqual(queue.rows[0].payload,{grades:[{enrollmentId,points:18,comment:"Très bien"}]});
  store.enrollmentRecords.set(enrollmentId,{...store.enrollmentRecords.get(enrollmentId)!,syncState:"PENDING"});
  await assert.rejects(()=>client.enqueueAssessmentGrades(assessmentId,[{enrollmentId,points:19}]),/ASSESSMENT_ROSTER_NOT_SYNCED/);
  store.enrollmentRecords.set(enrollmentId,{...store.enrollmentRecords.get(enrollmentId)!,syncState:"SYNCED"});
  await assert.rejects(()=>client.enqueueAssessmentGrades(assessmentId,[{enrollmentId,points:21}]),/GRADE|ASSESSMENT/);
});

nodeTest("PWA sync loads the encrypted assessment snapshot and applies subsequent assessment Pull changes", async () => {
  const store=new MemoryStore();
  store.value={deviceKey:"device-key",deviceId:"70000000-0000-4000-8000-000000000001",cursor:"assessment-cursor-0",initialized:true,
    academicYearsInitialized:true,catalogInitialized:true,enrollmentsInitialized:true,attendanceInitialized:true,attendanceReadable:true,
    assessmentInitialized:false,assessmentReadable:false};
  const assessmentId="61000000-0000-4000-8000-000000000002";
  const enrollmentId="53000000-0000-4000-8000-000000000001";
  const aggregate:LocalAssessment={assessment:{id:assessmentId,schoolClassId:"51000000-0000-4000-8000-000000000001",
    academicYearId:"50000000-0000-4000-8000-000000000001",subjectId:"52000000-0000-4000-8000-000000000001",
    title:"Contrôle",assessmentType:"TEST",period:"T1",heldOn:"2026-12-10",maxPoints:"20.00",coefficient:"1.00",
    status:"DRAFT",publishedAt:null,syncVersion:1,createdAt:"2026-12-01T00:00:00.000Z",updatedAt:"2026-12-10T00:00:00.000Z"},
    grades:[{id:"62000000-0000-4000-8000-000000000001",enrollmentId,points:"15.00",comment:null,syncVersion:1,updatedAt:"2026-12-10T00:00:00.000Z"}]};
  const changed:LocalAssessment={...aggregate,assessment:{...aggregate.assessment,syncVersion:2,updatedAt:"2026-12-11T00:00:00.000Z"},
    grades:[{...aggregate.grades[0],points:"18.00",syncVersion:2,updatedAt:"2026-12-11T00:00:00.000Z"}]};
  const fetcher=async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=String(input);
    if(url.endsWith("/snapshot"))return response({assessments:[aggregate],assessmentsReadable:true,assessmentsOnly:true});
    if(url.endsWith("/pull")){
      const body=JSON.parse(String(init?.body)) as Record<string,unknown>;
      assert.equal(body.assessmentGrades,true);
      return response({changes:[{entityType:"assessment",entityId:assessmentId,changeVersion:2,data:{assessment:changed}}],
        nextCursor:"assessment-cursor-2",hasMore:false,assessmentsReadable:true});
    }
    throw new Error("Unexpected endpoint: "+url);
  };
  const client=new PwaSyncClient(store,fetcher,new SyncOutbox(new EmptyQueue()));
  const summary=await client.syncOnce();
  assert.equal(summary.pulled,1);
  assert.equal(store.value?.assessmentInitialized,true);
  assert.equal(store.value?.assessmentReadable,true);
  assert.equal((await client.localAssessments())[0].assessment.syncVersion,2);
  assert.equal((await client.localAssessments())[0].grades[0].points,"18.00");
  assert.equal((await client.localAssessments())[0].syncState,"SYNCED");
  assert.equal(store.value?.cursor,"assessment-cursor-2");
});


nodeTest("attendance conflict can be rebased onto the latest server version", async () => {
  const store=new AttendanceMemoryStore();
  const sheetId="64000000-0000-4000-8000-000000000001";
  const classId="65000000-0000-4000-8000-000000000001";
  const yearId="66000000-0000-4000-8000-000000000001";
  const enrollmentId="67000000-0000-4000-8000-000000000001";
  store.value={deviceKey:"device-key",deviceId:"68000000-0000-4000-8000-000000000001",cursor:"cursor",initialized:true,
    enrollmentsInitialized:true,attendanceInitialized:true,attendanceReadable:true};
  store.classRecords.set(classId,{id:classId,academicYearId:yearId,campusId:null,name:"6e A",code:"6A",educationStage:"PRIMARY",gradeLevel:"6e",capacity:40,syncVersion:1,createdAt:"2026-01-01T00:00:00.000Z",updatedAt:"2026-01-01T00:00:00.000Z"});
  store.academicYearRecords.set(yearId,{id:yearId,name:"2026-2027",startsOn:"2026-09-01",endsOn:"2027-06-30",status:"ACTIVE",syncVersion:1,createdAt:"2026-01-01T00:00:00.000Z",updatedAt:"2026-01-01T00:00:00.000Z"});
  store.enrollmentRecords.set(enrollmentId,{id:enrollmentId,studentId:"69000000-0000-4000-8000-000000000001",academicYearId:yearId,schoolClassId:classId,status:"ACTIVE",syncVersion:1,enrolledAt:"2026-09-01T00:00:00.000Z",withdrawnAt:null,createdAt:"2026-09-01T00:00:00.000Z",updatedAt:"2026-09-01T00:00:00.000Z"});
  const local:LocalAttendanceSheet={id:sheetId,schoolClassId:classId,attendanceDate:"2026-12-30",syncVersion:3,
    records:[{enrollmentId,status:"ABSENT",reason:"Correction locale"}],createdAt:"2026-12-30T08:00:00.000Z",updatedAt:"2026-12-30T09:00:00.000Z",syncState:"CONFLICT"};
  const server:LocalAttendanceSheet={...local,syncVersion:4,records:[{enrollmentId,status:"PRESENT",reason:null}],syncState:"SYNCED"};
  store.attendanceRecords.set(sheetId,local);
  const queue=new EmptyQueue();
  queue.rows.push({id:"70000000-0000-4000-8000-000000000001",idempotencyKey:"70000000-0000-4000-8000-000000000002",
    aggregateType:"attendance_sheet",aggregateId:sheetId,operationKind:"UPDATE",sequence:3,baseVersion:2,
    payload:{classId,attendanceDate:local.attendanceDate,records:local.records},createdAt:1,state:"BLOCKED",attempts:1,nextAttemptAt:1,leaseUntil:null,lastError:"ATTENDANCE_SHEET_VERSION_CONFLICT"});
  const outbox=new SyncOutbox(queue,()=>1000,()=>"70000000-0000-4000-8000-000000000003");
  const client=new PwaSyncClient(store,async(_input,init)=>{
    const body=JSON.parse(String(init?.body));
    if(body.enrollmentsOnly)return response({enrollments:[...store.enrollmentRecords.values()],enrollmentsComplete:true});
    if(body.attendanceOnly)return response({attendanceSheets:[server],attendanceReadable:true});
    return response({});
  },outbox,()=>"70000000-0000-4000-8000-000000000004");
  assert.equal(await client.canRetryAttendanceConflict(sheetId),true);
  const result=await client.resolveAttendanceConflict(sheetId,"LOCAL");
  assert.equal(result[0]?.records[0]?.status,"ABSENT");
  assert.equal(result[0]?.syncVersion,5);
  assert.equal(result[0]?.syncState,"PENDING");
  assert.equal(queue.rows.length,1);
  assert.equal(queue.rows[0]?.state,"PENDING");
  assert.equal(queue.rows[0]?.baseVersion,4);
  assert.equal(queue.rows[0]?.operationKind,"UPDATE");
});


nodeTest("attendance deletion remains locally represented until server acknowledgement and can be retried after conflict", async () => {
  const store=new AttendanceMemoryStore();
  const sheetId="64000000-0000-4000-8000-000000000011";
  const classId="65000000-0000-4000-8000-000000000011";
  const yearId="66000000-0000-4000-8000-000000000011";
  const enrollmentId="67000000-0000-4000-8000-000000000011";
  store.value={deviceKey:"device-key",deviceId:"68000000-0000-4000-8000-000000000011",cursor:"cursor",initialized:true,
    enrollmentsInitialized:true,attendanceInitialized:true,attendanceReadable:true};
  store.classRecords.set(classId,{id:classId,academicYearId:yearId,campusId:null,name:"6e B",code:"6B",educationStage:"PRIMARY",gradeLevel:"6e",capacity:40,syncVersion:1,createdAt:"2026-01-01T00:00:00.000Z",updatedAt:"2026-01-01T00:00:00.000Z"});
  store.academicYearRecords.set(yearId,{id:yearId,name:"2026-2027",startsOn:"2026-09-01",endsOn:"2027-06-30",status:"ACTIVE",syncVersion:1,createdAt:"2026-01-01T00:00:00.000Z",updatedAt:"2026-01-01T00:00:00.000Z"});
  store.enrollmentRecords.set(enrollmentId,{id:enrollmentId,studentId:"69000000-0000-4000-8000-000000000011",academicYearId:yearId,schoolClassId:classId,status:"ACTIVE",syncVersion:1,enrolledAt:"2026-09-01T00:00:00.000Z",withdrawnAt:null,createdAt:"2026-09-01T00:00:00.000Z",updatedAt:"2026-09-01T00:00:00.000Z"});
  const local:LocalAttendanceSheet={id:sheetId,schoolClassId:classId,attendanceDate:"2026-12-30",syncVersion:2,
    records:[{enrollmentId,status:"ABSENT",reason:null}],createdAt:"2026-12-30T08:00:00.000Z",updatedAt:"2026-12-30T09:00:00.000Z",syncState:"SYNCED"};
  const server:LocalAttendanceSheet={...local,syncVersion:2};
  store.attendanceRecords.set(sheetId,local);
  const queue=new EmptyQueue();
  const outbox=new SyncOutbox(queue,()=>1000,()=>"70000000-0000-4000-8000-000000000013");
  const client=new PwaSyncClient(store,async(_input,init)=>{
    const body=JSON.parse(String(init?.body));
    if(body.enrollmentsOnly)return response({enrollments:[...store.enrollmentRecords.values()],enrollmentsComplete:true});
    if(body.attendanceOnly)return response({attendanceSheets:[server],attendanceReadable:true});
    return response({});
  },outbox,()=>"70000000-0000-4000-8000-000000000014");
  await client.enqueueAttendanceSheetDelete(sheetId);
  assert.equal((await store.attendanceSheets())[0]?.syncState,"PENDING_DELETE");
  await store.applyAttendanceSnapshot([server],true,true);
  assert.equal((await store.attendanceSheets())[0]?.syncState,"PENDING_DELETE","a snapshot must not erase a pending local deletion");
  assert.equal(queue.rows[0]?.operationKind,"DELETE");
  queue.rows[0]={...queue.rows[0]!,state:"BLOCKED",lastError:"ATTENDANCE_SHEET_VERSION_CONFLICT"};
  await store.upsertAttendanceSheet({...local,syncState:"CONFLICT"});
  assert.equal(await client.canRetryAttendanceConflict(sheetId),true);
  await client.resolveAttendanceConflict(sheetId,"LOCAL");
  assert.equal((await store.attendanceSheets()).length,1);
  assert.equal((await store.attendanceSheets())[0]?.syncState,"PENDING_DELETE");
  assert.equal(queue.rows.length,1);
  assert.equal(queue.rows[0]?.operationKind,"DELETE");
  assert.equal(queue.rows[0]?.state,"PENDING");
  assert.equal(queue.rows[0]?.baseVersion,2);
});


nodeTest("attendance Pull does not erase unresolved conflicts or pending deletions", async () => {
  const store=new AttendanceMemoryStore();
  const id="64000000-0000-4000-8000-000000000021";
  const base:LocalAttendanceSheet={id,schoolClassId:"65000000-0000-4000-8000-000000000021",attendanceDate:"2026-12-30",
    syncVersion:2,records:[{enrollmentId:"67000000-0000-4000-8000-000000000021",status:"ABSENT",reason:null}],
    createdAt:"2026-12-30T08:00:00.000Z",updatedAt:"2026-12-30T09:00:00.000Z"};
  const newer={...base,syncVersion:3,records:[{...base.records[0],status:"PRESENT" as const}]};
  store.attendanceRecords.set(id,{...base,syncState:"CONFLICT"});
  await store.applyChanges([{entityType:"attendance_sheet",entityId:id,changeVersion:3,data:{attendanceSheet:newer}}],"conflict-pull");
  assert.equal((await store.attendanceSheets())[0]?.syncState,"CONFLICT");
  assert.equal((await store.attendanceSheets())[0]?.records[0]?.status,"ABSENT");
  store.attendanceRecords.set(id,{...base,syncState:"PENDING_DELETE"});
  await store.applyChanges([{entityType:"attendance_sheet",entityId:id,changeVersion:3,data:{attendanceSheet:newer}}],"pending-delete-pull");
  assert.equal((await store.attendanceSheets())[0]?.syncState,"PENDING_DELETE");
  await store.applyChanges([{entityType:"attendance_sheet",entityId:id,changeVersion:3,data:{tombstone:{id,version:3,deletedAt:"2026-12-31T00:00:00.000Z"}}}],"delete-ack-pull");
  assert.equal((await store.attendanceSheets()).length,0);
});


nodeTest("attendance Pull acknowledges a matching pending CREATE or UPDATE", async () => {
  const store=new AttendanceMemoryStore();
  const id="64000000-0000-4000-8000-000000000031";
  const base:LocalAttendanceSheet={id,schoolClassId:"65000000-0000-4000-8000-000000000031",attendanceDate:"2026-12-30",
    syncVersion:3,records:[{enrollmentId:"67000000-0000-4000-8000-000000000031",status:"ABSENT",reason:"local"}],
    createdAt:"2026-12-30T08:00:00.000Z",updatedAt:"2026-12-30T09:00:00.000Z",syncState:"PENDING"};
  const canonical:LocalAttendanceSheet={...base,records:[{...base.records[0],reason:"server canonical"}]};
  store.attendanceRecords.set(id,base);
  await store.applyChanges([{entityType:"attendance_sheet",entityId:id,changeVersion:3,data:{attendanceSheet:canonical}}],"attendance-ack");
  const saved=(await store.attendanceSheets())[0];
  assert.equal(saved?.syncState,"SYNCED");
  assert.equal(saved?.records[0]?.reason,"server canonical");
});

nodeTest("attendance Pull does not replace a newer local pending update with an older server version", async () => {
  const store=new AttendanceMemoryStore();
  const id="64000000-0000-4000-8000-000000000032";
  const base:LocalAttendanceSheet={id,schoolClassId:"65000000-0000-4000-8000-000000000032",attendanceDate:"2026-12-30",
    syncVersion:4,records:[{enrollmentId:"67000000-0000-4000-8000-000000000032",status:"ABSENT",reason:"new local"}],
    createdAt:"2026-12-30T08:00:00.000Z",updatedAt:"2026-12-30T09:00:00.000Z",syncState:"PENDING"};
  const stale:LocalAttendanceSheet={...base,syncVersion:3,records:[{...base.records[0],status:"PRESENT",reason:"stale server"}]};
  store.attendanceRecords.set(id,base);
  await store.applyChanges([{entityType:"attendance_sheet",entityId:id,changeVersion:3,data:{attendanceSheet:stale}}],"attendance-stale-pull");
  const saved=(await store.attendanceSheets())[0];
  assert.equal(saved?.syncState,"PENDING");
  assert.equal(saved?.syncVersion,4);
  assert.equal(saved?.records[0]?.reason,"new local");
});

nodeTest("attendance IndexedDB applies delete acknowledgements and ignores stale tombstones", async () => {
  const factory=new IDBFactory();
  const databaseName="klarysmart-attendance-delete-ack-test";
  const store=new (await import("../src/sync/client.js")).IndexedDbSyncClientStore(factory,globalThis.crypto,databaseName);
  const pendingDelete:LocalAttendanceSheet={id:"64000000-0000-4000-8000-000000000041",
    schoolClassId:"65000000-0000-4000-8000-000000000041",attendanceDate:"2026-12-30",syncVersion:2,
    records:[{enrollmentId:"67000000-0000-4000-8000-000000000041",status:"ABSENT",reason:null}],
    createdAt:"2026-12-30T08:00:00.000Z",updatedAt:"2026-12-30T09:00:00.000Z",syncState:"PENDING_DELETE"};
  const newerPending:LocalAttendanceSheet={...pendingDelete,id:"64000000-0000-4000-8000-000000000042",
    schoolClassId:"65000000-0000-4000-8000-000000000042",syncVersion:4,syncState:"PENDING"};
  try {
    await store.saveState({deviceKey:"test-key",deviceId:"68000000-0000-4000-8000-000000000041",
      cursor:"before-delete",initialized:true,attendanceInitialized:true,attendanceReadable:true});
    await store.upsertAttendanceSheet(pendingDelete);
    await store.upsertAttendanceSheet(newerPending);
    await store.applyChanges([
      {entityType:"attendance_sheet",entityId:pendingDelete.id,changeVersion:3,
        data:{tombstone:{id:pendingDelete.id,version:3,deletedAt:"2026-12-31T00:00:00.000Z"}}},
      {entityType:"attendance_sheet",entityId:newerPending.id,changeVersion:3,
        data:{tombstone:{id:newerPending.id,version:3,deletedAt:"2026-12-31T00:00:00.000Z"}}},
    ],"after-delete-ack");
    const remaining=await store.attendanceSheets();
    assert.equal(remaining.length,1);
    assert.equal(remaining[0]?.id,newerPending.id);
    assert.equal(remaining[0]?.syncState,"PENDING");
    assert.equal(remaining[0]?.syncVersion,4);
    assert.equal((await store.state())?.cursor,"after-delete-ack");
  } finally {
    await store.close();
    await new Promise<void>((resolve,reject)=>{
      const request=factory.deleteDatabase(databaseName);
      request.onsuccess=()=>resolve();
      request.onerror=()=>reject(request.error);
      request.onblocked=()=>reject(new Error("Suppression de la base IndexedDB de test bloquée."));
    });
    await new Promise<void>((resolve,reject)=>{
      const request=factory.deleteDatabase(databaseName+"-keys");
      request.onsuccess=()=>resolve();
      request.onerror=()=>reject(request.error);
      request.onblocked=()=>reject(new Error("Suppression de la base de clés IndexedDB de test bloquée."));
    });
  }
});

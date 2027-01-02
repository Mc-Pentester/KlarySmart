import { SYNC_DATABASE_VERSION, SYNC_OBJECT_STORE_NAMES } from "./database.js";
import { createGuardianSnapshotCache, GuardianSnapshotCache, type GuardianSnapshot, type GuardianSyncChange } from "./guardian-cache.js";
import { IndexedDbDeviceKeyStore, SyncPayloadCipher, type EncryptedSyncPayload } from "./crypto.js";
import { SyncOutbox, IndexedDbSyncQueueStore, type SyncQueueEntry } from "./outbox.js";
import { studentIdentificationCode } from "./student-code.js";
import { TimetableSnapshotCache, type LocalTimetableSlot } from "./timetable-cache.js";

export interface LocalStudent {
  id: string;
  studentCode: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  campusId: string | null;
  status: string;
  syncVersion: number;
}
export interface LocalCampus {
  id: string;
  name: string;
  code: string;
  syncVersion: number;
  createdAt: string;
  updatedAt: string;
}
export interface LocalAcademicYear {
  id: string; name: string; startsOn: string; endsOn: string; status: "PLANNED" | "ACTIVE" | "CLOSED";
  syncVersion: number; createdAt: string; updatedAt: string;
}
export interface LocalSchoolClass { id:string; academicYearId:string; campusId:string|null; name:string; code:string; educationStage:string; gradeLevel:string; capacity:number|null; syncVersion:number; createdAt:string; updatedAt:string; }
export interface LocalSubject { id:string; code:string; name:string; syncVersion:number; createdAt:string; updatedAt:string; }
export interface LocalClassSubject { schoolClassId:string; academicYearId:string; subjectId:string; syncVersion:number; createdAt:string; updatedAt:string; }
export interface LocalEnrollment { id:string; studentId:string; academicYearId:string; schoolClassId:string; status:"ACTIVE"|"WITHDRAWN"; syncVersion:number; enrolledAt:string; withdrawnAt:string|null; createdAt:string; updatedAt:string; syncState?:"PENDING"|"SYNCED"|"CONFLICT"; }
export interface LocalAttendanceRecord { enrollmentId:string; status:"PRESENT"|"ABSENT"|"LATE"|"EXCUSED"; reason:string|null; }
export interface LocalAttendanceSheet { id:string; schoolClassId:string; attendanceDate:string; syncVersion:number; records:LocalAttendanceRecord[]; createdAt:string; updatedAt:string; syncState?:"PENDING"|"PENDING_DELETE"|"SYNCED"|"CONFLICT"; }

export interface LocalGrade { id: string; enrollmentId: string; points: string; comment: string | null; syncVersion: number; updatedAt: string; }
export interface LocalAssessmentDetails {
  id: string; schoolClassId: string; academicYearId: string; subjectId: string; title: string;
  assessmentType: string; period: string; heldOn: string; maxPoints: string; coefficient: string;
  status: "DRAFT" | "PUBLISHED"; publishedAt: string | null; syncVersion: number; createdAt: string; updatedAt: string;
}
export interface LocalAssessment { assessment: LocalAssessmentDetails; grades: LocalGrade[]; syncState?: "PENDING" | "SYNCED" | "CONFLICT"; }
export interface LocalReportCard { reportCard: { id:string; enrollmentId:string; academicYearId:string; period:string; status:"ISSUED"|"VOIDED"; snapshot:Record<string,unknown>; issuedAt:string; voidedAt:string|null; voidReason:string|null; syncVersion:number; }; }
interface ClientState {
  deviceKey: string; deviceId: string | null; cursor: string | null; initialized: boolean; academicYearsInitialized?: boolean; catalogInitialized?: boolean; enrollmentsInitialized?: boolean;
  awaiting?: Array<{ aggregateId: string; version: number }>;
  attendanceInitialized?: boolean; attendanceReadable?: boolean; assessmentInitialized?: boolean; assessmentReadable?: boolean; reportCardsInitialized?:boolean; reportCardsReadable?:boolean; reportCardsSnapshotInProgress?:boolean; reportCardsSnapshotPageCursor?:string|null; reportCardsSnapshotHighWaterCursor?:string|null;
}
interface StoredStudent { id: string; version: number; context: { idempotencyKey: string; aggregateType: string; aggregateId: string; sequence: number; baseVersion: number }; payload: EncryptedSyncPayload }
interface StoredCampus { id: string; version: number; context: { idempotencyKey: string; aggregateType: string; aggregateId: string; sequence: number; baseVersion: number }; payload: EncryptedSyncPayload }
interface StoredAcademicYear { id: string; version: number; context: { idempotencyKey: string; aggregateType: string; aggregateId: string; sequence: number; baseVersion: number }; payload: EncryptedSyncPayload }
interface StoredCatalog { id:string; entityType:"school_class"|"subject"|"class_subject"; entityId:string; version:number; context:{idempotencyKey:string;aggregateType:string;aggregateId:string;sequence:number;baseVersion:number}; payload:EncryptedSyncPayload }
interface StoredEnrollment { id:string; version:number; context:{idempotencyKey:string;aggregateType:string;aggregateId:string;sequence:number;baseVersion:number}; payload:EncryptedSyncPayload }
interface StoredAttendanceSheet { id:string; version:number; context:{idempotencyKey:string;aggregateType:string;aggregateId:string;sequence:number;baseVersion:number}; payload:EncryptedSyncPayload }
interface StoredAssessment { id:string; version:number; context:{idempotencyKey:string;aggregateType:string;aggregateId:string;sequence:number;baseVersion:number}; payload:EncryptedSyncPayload }
interface StoredReportCard { id:string; version:number; context:{idempotencyKey:string;aggregateType:string;aggregateId:string;sequence:number;baseVersion:number}; payload:EncryptedSyncPayload }
export interface SyncClientStore {
  state(): Promise<ClientState | null>;
  saveState(state: ClientState): Promise<void>;
  students(): Promise<LocalStudent[]>;
  campuses(): Promise<LocalCampus[]>;
  academicYears(): Promise<LocalAcademicYear[]>;
  enrollments(): Promise<LocalEnrollment[]>;
  attendanceSheets?(): Promise<LocalAttendanceSheet[]>;
  upsertAttendanceSheet?(sheet:LocalAttendanceSheet):Promise<void>;
  removeAttendanceSheet?(sheetId:string):Promise<void>;
  applyAttendanceSnapshot?(sheets:LocalAttendanceSheet[],complete:boolean,readable?:boolean,excludedIds?:readonly string[]):Promise<void>;
  setAttendanceSyncState?(sheetId:string,syncState:"SYNCED"|"CONFLICT"):Promise<void>;
  assessments?(): Promise<LocalAssessment[]>;
  upsertAssessment?(assessment:LocalAssessment): Promise<void>;
  applyAssessmentSnapshot?(assessments:LocalAssessment[],complete:boolean,readable?:boolean,excludedIds?:readonly string[]):Promise<void>;
  setAssessmentSyncState?(assessmentId:string,syncState:"SYNCED"|"CONFLICT"):Promise<void>;
  reportCards?():Promise<LocalReportCard[]>;
  applyReportCardSnapshot?(cards:LocalReportCard[],complete:boolean,readable?:boolean):Promise<void>;
  beginReportCardSnapshot?():Promise<void>;
  appendReportCardSnapshotPage?(cards:LocalReportCard[],nextPageCursor:string|null,snapshotCursor:string):Promise<void>;
  commitReportCardSnapshot?():Promise<void>;
  upsertEnrollment(enrollment:LocalEnrollment):Promise<void>;
  setEnrollmentSyncState(enrollmentId:string,syncState:"SYNCED"|"CONFLICT"):Promise<void>;
  applyEnrollmentSnapshot(enrollments:LocalEnrollment[],complete:boolean,excludedIds?:readonly string[]):Promise<void>;
  catalog(): Promise<{classes:LocalSchoolClass[];subjects:LocalSubject[];classSubjects:LocalClassSubject[]}>;
  applyCatalogSnapshot(classes:LocalSchoolClass[],subjects:LocalSubject[],classSubjects:LocalClassSubject[],catalogComplete?:boolean):Promise<void>;
  upsertStudent(student: LocalStudent): Promise<void>;
  removeStudent(studentId: string): Promise<void>;
  removeCampus(campusId: string): Promise<void>;
  applySnapshot(students: LocalStudent[], cursor: string, campuses?: LocalCampus[], academicYears?: LocalAcademicYear[], classes?:LocalSchoolClass[], subjects?:LocalSubject[], classSubjects?:LocalClassSubject[], catalogComplete?:boolean, enrollments?:LocalEnrollment[], attendanceSheets?:LocalAttendanceSheet[], attendanceReadable?:boolean): Promise<void>;
  applyAcademicYearSnapshot(academicYears: LocalAcademicYear[]): Promise<void>;
  applyChanges(changes: SyncChange[], cursor: string): Promise<void>;
}
export interface SyncChange {
  entityType: string; entityId: string; changeVersion: number;
  data: { student?: LocalStudent; campus?: LocalCampus; academicYear?: LocalAcademicYear; schoolClass?:LocalSchoolClass; subject?:LocalSubject; classSubject?:LocalClassSubject; enrollment?:LocalEnrollment; attendanceSheet?:LocalAttendanceSheet; assessment?:LocalAssessment; reportCard?:LocalReportCard["reportCard"]; tombstone?: { id: string; version: number; deletedAt: string } };
}
export interface SyncSummary {
  registered: boolean; snapshotApplied: boolean; pushed: number; blocked: number;
  retried: number; pulled: number; pages: number; hasMore: boolean; serverPending: number; localPending: number;
}
export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly originalError?: unknown,
    readonly requestPath?: string,
    readonly retryAfterMs?: number,
  ) {
    super(code);
    this.name = "SyncHttpError";
  }
}
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function normalizeStudent(value: unknown): LocalStudent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const s = value as Record<string, unknown>;
  if (typeof s.id !== "string" || typeof s.firstName !== "string" || typeof s.lastName !== "string" ||
      (typeof s.dateOfBirth !== "string" && s.dateOfBirth !== null) ||
      (typeof s.campusId !== "string" && s.campusId !== null) ||
      typeof s.status !== "string" || !Number.isSafeInteger(s.syncVersion) || (s.syncVersion as number) < 1) return null;
  let studentCode = "";
  try {
    studentCode = typeof s.studentCode === "string" ? s.studentCode :
      typeof s.admissionNumber === "string" ? studentIdentificationCode(s.id) : "";
  } catch { return null; }
  if (!/^KLS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(studentCode)) return null;
  const { admissionNumber: _legacyAdmissionNumber, ...rest } = s;
  return { ...rest, studentCode } as LocalStudent;
}
function isStudent(value: unknown): value is LocalStudent {
  return normalizeStudent(value) !== null;
}
function contextFor(student: LocalStudent) {
  return { idempotencyKey: student.id, aggregateType: "student", aggregateId: student.id,
    sequence: student.syncVersion, baseVersion: student.syncVersion - 1 };
}
function normalizeCampus(value: unknown): LocalCampus | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const campus = value as Record<string, unknown>;
  if (typeof campus.id !== "string" || typeof campus.name !== "string" || typeof campus.code !== "string" ||
      !Number.isSafeInteger(campus.syncVersion) || (campus.syncVersion as number) < 1 ||
      typeof campus.createdAt !== "string" || Number.isNaN(Date.parse(campus.createdAt)) ||
      typeof campus.updatedAt !== "string" || Number.isNaN(Date.parse(campus.updatedAt))) return null;
  return campus as unknown as LocalCampus;
}
function contextForCampus(campus: LocalCampus) {
  return { idempotencyKey: campus.id, aggregateType: "campus", aggregateId: campus.id,
    sequence: campus.syncVersion, baseVersion: campus.syncVersion - 1 };
}
function normalizeAcademicYear(value: unknown): LocalAcademicYear | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const year = value as Record<string, unknown>;
  if (typeof year.id !== "string" || typeof year.name !== "string" ||
      typeof year.startsOn !== "string" || Number.isNaN(Date.parse(year.startsOn)) ||
      typeof year.endsOn !== "string" || Number.isNaN(Date.parse(year.endsOn)) ||
      !["PLANNED", "ACTIVE", "CLOSED"].includes(String(year.status)) ||
      !Number.isSafeInteger(year.syncVersion) || (year.syncVersion as number) < 1 ||
      typeof year.createdAt !== "string" || Number.isNaN(Date.parse(year.createdAt)) ||
      typeof year.updatedAt !== "string" || Number.isNaN(Date.parse(year.updatedAt))) return null;
  return year as unknown as LocalAcademicYear;
}
function normalizeSchoolClass(value: unknown): LocalSchoolClass | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.academicYearId !== "string" || (typeof row.campusId !== "string" && row.campusId !== null) || typeof row.name !== "string" || typeof row.code !== "string" || typeof row.educationStage !== "string" || typeof row.gradeLevel !== "string" || (typeof row.capacity !== "number" && row.capacity !== null) || !Number.isSafeInteger(row.syncVersion) || (row.syncVersion as number) < 1 || typeof row.createdAt !== "string" || Number.isNaN(Date.parse(row.createdAt)) || typeof row.updatedAt !== "string" || Number.isNaN(Date.parse(row.updatedAt))) return null;
  return row as unknown as LocalSchoolClass;
}
function normalizeSubject(value: unknown): LocalSubject | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.code !== "string" || typeof row.name !== "string" || !Number.isSafeInteger(row.syncVersion) || (row.syncVersion as number) < 1 || typeof row.createdAt !== "string" || Number.isNaN(Date.parse(row.createdAt)) || typeof row.updatedAt !== "string" || Number.isNaN(Date.parse(row.updatedAt))) return null;
  return row as unknown as LocalSubject;
}
function normalizeClassSubject(value: unknown): LocalClassSubject | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.schoolClassId !== "string" || typeof row.academicYearId !== "string" || typeof row.subjectId !== "string" || !Number.isSafeInteger(row.syncVersion) || (row.syncVersion as number) < 1 || typeof row.createdAt !== "string" || Number.isNaN(Date.parse(row.createdAt)) || typeof row.updatedAt !== "string" || Number.isNaN(Date.parse(row.updatedAt))) return null;
  return row as unknown as LocalClassSubject;
}
function contextForAcademicYear(year: LocalAcademicYear) {
  return { idempotencyKey: year.id, aggregateType: "academic_year", aggregateId: year.id,
    sequence: year.syncVersion, baseVersion: year.syncVersion - 1 };
}
export function mergeEnrollmentSnapshotRows(
  serverRows: LocalEnrollment[],
  localRows: LocalEnrollment[],
  complete: boolean,
  excludedIds: readonly string[] = [],
): LocalEnrollment[] {
  const merged = new Map<string, LocalEnrollment>();
  for (const row of serverRows) merged.set(row.id, { ...row, syncState: "SYNCED" });
  if (!complete) return [...merged.values()];
  const excluded = new Set(excludedIds);
  for (const row of localRows) {
    if (excluded.has(row.id) || (row.syncState !== "PENDING" && row.syncState !== "CONFLICT")) continue;
    const canonical = merged.get(row.id);
    if (!canonical || row.syncVersion > canonical.syncVersion) merged.set(row.id, row);
  }
  return [...merged.values()];
}

function normalizeEnrollment(value: unknown): LocalEnrollment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.studentId !== "string" || typeof row.academicYearId !== "string" ||
      typeof row.schoolClassId !== "string" || !["ACTIVE","WITHDRAWN"].includes(String(row.status)) ||
      !Number.isSafeInteger(row.syncVersion) || (row.syncVersion as number) < 1 ||
      typeof row.enrolledAt !== "string" || Number.isNaN(Date.parse(row.enrolledAt)) ||
      (typeof row.withdrawnAt !== "string" && row.withdrawnAt !== null) ||
      (typeof row.withdrawnAt === "string" && Number.isNaN(Date.parse(row.withdrawnAt))) ||
      typeof row.createdAt !== "string" || Number.isNaN(Date.parse(row.createdAt)) ||
      typeof row.updatedAt !== "string" || Number.isNaN(Date.parse(row.updatedAt)) ||
      (row.syncState !== undefined && !["PENDING","SYNCED","CONFLICT"].includes(String(row.syncState)))) return null;
  return { ...row, syncState: row.syncState === "PENDING" || row.syncState === "CONFLICT" ? row.syncState : "SYNCED" } as unknown as LocalEnrollment;
}
function contextForEnrollment(enrollment: LocalEnrollment) {
  return { idempotencyKey: enrollment.id, aggregateType: "student_enrollment", aggregateId: enrollment.id,
    sequence: enrollment.syncVersion, baseVersion: enrollment.syncVersion - 1 };
}

function normalizeAttendanceSheet(value:unknown):LocalAttendanceSheet|null {
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const row=value as Record<string,unknown>;
  if(typeof row.id!=="string"||typeof row.schoolClassId!=="string"||
    typeof row.attendanceDate!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(row.attendanceDate)||
    Number.isNaN(Date.parse(row.attendanceDate))||
    !Number.isSafeInteger(row.syncVersion)||(row.syncVersion as number)<1||
    typeof row.createdAt!=="string"||Number.isNaN(Date.parse(row.createdAt))||
    typeof row.updatedAt!=="string"||Number.isNaN(Date.parse(row.updatedAt))||
    !Array.isArray(row.records)||row.records.length<1||row.records.length>500||
    (row.syncState!==undefined&&!["PENDING","PENDING_DELETE","SYNCED","CONFLICT"].includes(String(row.syncState))))return null;
  const seen=new Set<string>();
  for(const item of row.records){
    if(!item||typeof item!=="object"||Array.isArray(item))return null;
    const record=item as Record<string,unknown>;
    if(typeof record.enrollmentId!=="string"||!["PRESENT","ABSENT","LATE","EXCUSED"].includes(String(record.status))||
      (record.reason!==null&&typeof record.reason!=="string")||
      (typeof record.reason==="string"&&record.reason.length>500)||seen.has(record.enrollmentId))return null;
    seen.add(record.enrollmentId);
  }
  return {...row,syncState:row.syncState==="PENDING"||row.syncState==="PENDING_DELETE"||row.syncState==="CONFLICT"?row.syncState:"SYNCED"} as unknown as LocalAttendanceSheet;
}
function contextForAttendanceSheet(sheet:LocalAttendanceSheet) {
  return {idempotencyKey:sheet.id,aggregateType:"attendance_sheet",
    aggregateId:sheet.id,sequence:sheet.syncVersion,baseVersion:sheet.syncVersion-1};
}


function normalizeAssessment(value: unknown): LocalAssessment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const a = row.assessment as Record<string, unknown> | undefined;
  if (!a || typeof a !== "object" || Array.isArray(a) ||
      typeof a.id !== "string" || typeof a.schoolClassId !== "string" || typeof a.academicYearId !== "string" ||
      typeof a.subjectId !== "string" || typeof a.title !== "string" || typeof a.assessmentType !== "string" ||
      typeof a.period !== "string" || typeof a.heldOn !== "string" || Number.isNaN(Date.parse(a.heldOn)) ||
      typeof a.maxPoints !== "string" || !Number.isFinite(Number(a.maxPoints)) || Number(a.maxPoints) <= 0 ||
      typeof a.coefficient !== "string" || !Number.isFinite(Number(a.coefficient)) || Number(a.coefficient) <= 0 ||
      !["DRAFT", "PUBLISHED"].includes(String(a.status)) ||
      (typeof a.publishedAt !== "string" && a.publishedAt !== null) ||
      !Number.isSafeInteger(a.syncVersion) || (a.syncVersion as number) < 1 ||
      typeof a.createdAt !== "string" || Number.isNaN(Date.parse(a.createdAt)) ||
      typeof a.updatedAt !== "string" || Number.isNaN(Date.parse(a.updatedAt)) ||
      !Array.isArray(row.grades) || row.grades.length > 500 ||
      (row.syncState !== undefined && !["PENDING", "SYNCED", "CONFLICT"].includes(String(row.syncState)))) return null;
  const seen = new Set<string>();
  const grades: LocalGrade[] = [];
  for (const item of row.grades) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const g = item as Record<string, unknown>;
    if (typeof g.id !== "string" || typeof g.enrollmentId !== "string" ||
        (typeof g.points !== "string" && typeof g.points !== "number") || !Number.isFinite(Number(g.points)) ||
        (typeof g.comment !== "string" && g.comment !== null) ||
        !Number.isSafeInteger(g.syncVersion) || (g.syncVersion as number) < 1 ||
        typeof g.updatedAt !== "string" || Number.isNaN(Date.parse(g.updatedAt)) || seen.has(g.enrollmentId)) return null;
    seen.add(g.enrollmentId);
    grades.push({ ...g, points: String(g.points) } as LocalGrade);
  }
  return { assessment: a as unknown as LocalAssessmentDetails, grades,
    syncState: row.syncState === "PENDING" || row.syncState === "CONFLICT" ? row.syncState : "SYNCED" };
}
function normalizeReportCard(value:unknown):LocalReportCard|null {
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const row=value as Record<string,unknown>;
  const card=row.reportCard as Record<string,unknown>|undefined;
  if(!card||typeof card!=="object"||Array.isArray(card)||
    typeof card.id!=="string"||typeof card.enrollmentId!=="string"||typeof card.academicYearId!=="string"||
    typeof card.period!=="string"||!card.period.trim()||
    !["ISSUED","VOIDED"].includes(String(card.status))||
    !card.snapshot||typeof card.snapshot!=="object"||Array.isArray(card.snapshot)||
    typeof card.issuedAt!=="string"||Number.isNaN(Date.parse(card.issuedAt))||
    (typeof card.voidedAt!=="string"&&card.voidedAt!==null)||
    (typeof card.voidReason!=="string"&&card.voidReason!==null)||
    !Number.isSafeInteger(card.syncVersion)||(card.syncVersion as number)<1)return null;
  if(typeof card.voidedAt==="string"&&Number.isNaN(Date.parse(card.voidedAt)))return null;
  return {reportCard:card as unknown as LocalReportCard["reportCard"]};
}
function contextForReportCard(value:LocalReportCard) {
  return {idempotencyKey:value.reportCard.id,
    aggregateType:"report_card",aggregateId:value.reportCard.id,sequence:value.reportCard.syncVersion,
    baseVersion:value.reportCard.syncVersion-1};
}
function contextForAssessment(value: LocalAssessment) {
  return { idempotencyKey: value.assessment.id, aggregateType: "assessment", aggregateId: value.assessment.id,
    sequence: value.assessment.syncVersion, baseVersion: value.assessment.syncVersion - 1 };
}

export class IndexedDbSyncClientStore implements SyncClientStore {
  private db?: Promise<IDBDatabase>;
  private readonly keyStore: IndexedDbDeviceKeyStore;
  private readonly cipher: SyncPayloadCipher;
  constructor(
    private readonly factory: IDBFactory = indexedDB,
    cryptoProvider: Crypto = globalThis.crypto,
    private readonly databaseName = "klarysmart-sync",
  ) {
    this.keyStore = new IndexedDbDeviceKeyStore(factory, cryptoProvider, Date.now, databaseName + "-keys");
    this.cipher = new SyncPayloadCipher(this.keyStore, cryptoProvider);
  }
  /**
   * Close both IndexedDB connections owned by this store. Call this when the
   * client is disposed (for example, in Node tests) before deleting its DBs.
   */
  async close(): Promise<void> {
    const database = this.db;
    this.db = undefined;
    if (database) {
      const db = await database.catch(() => undefined);
      db?.close();
    }
    await this.keyStore.close();
  }
  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, SYNC_DATABASE_VERSION);
      request.onupgradeneeded = (event) => {
        const oldVersion = event.oldVersion;
        const db = request.result;
        if (!db.objectStoreNames.contains("outbox")) {
          const outbox = db.createObjectStore("outbox", { keyPath: "id" });
          outbox.createIndex("idempotencyKey", "idempotencyKey", { unique: true });
          outbox.createIndex("aggregateSequence", ["aggregateType", "aggregateId", "sequence"], { unique: true });
        }
        const outboxStore = db.objectStoreNames.contains("outbox")
          ? request.transaction!.objectStore("outbox")
          : db.createObjectStore("outbox", { keyPath: "id" });
        if (!outboxStore.indexNames.contains("idempotencyKey")) outboxStore.createIndex("idempotencyKey", "idempotencyKey", { unique: true });
        if (!outboxStore.indexNames.contains("aggregateSequence")) outboxStore.createIndex("aggregateSequence", ["aggregateType", "aggregateId", "sequence"], { unique: true });
        for (const name of SYNC_OBJECT_STORE_NAMES) {
          if (name !== "outbox" && !db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: "id" });
          }
        }
        if (oldVersion < 3) {
          const cursorRequest = outboxStore.openCursor();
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
      request.onerror = () => reject(request.error ?? new Error("IndexedDB indisponible."));
      request.onblocked = () => reject(new Error("Mise à niveau IndexedDB bloquée par un autre onglet."));
    });
    return this.db;
  }
  async state(): Promise<ClientState | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction("sync-meta", "readonly").objectStore("sync-meta").get("state");
      req.onsuccess = () => resolve((req.result?.value as ClientState | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Lecture de l'état de synchronisation impossible."));
    });
  }
  async saveState(state: ClientState): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("sync-meta", "readwrite");
      tx.objectStore("sync-meta").put({ id: "state", value: state });
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  }
  async students(): Promise<LocalStudent[]> {
    const db = await this.open();
    const rows = await new Promise<StoredStudent[]>((resolve, reject) => {
      const req = db.transaction("students", "readonly").objectStore("students").getAll();
      req.onsuccess = () => resolve(req.result as StoredStudent[]); req.onerror = () => reject(req.error);
    });
    const result: LocalStudent[] = [];
    for (const row of rows) {
      const value = await this.cipher.decrypt(row.payload, row.context);
      const student = normalizeStudent(value);
      if (student) {
        // Rewrite only legacy decrypted records in place; keep the same UUID,
        // IndexedDB key, encryption key, and sync version.
        if (typeof value === "object" && value !== null && "admissionNumber" in value) {
          await this.upsertStudent(student);
        }
        result.push(student);
      }
    }
    return result;
  }
  async campuses(): Promise<LocalCampus[]> {
    const db = await this.open();
    const rows = await new Promise<StoredCampus[]>((resolve, reject) => {
      const req = db.transaction("campuses", "readonly").objectStore("campuses").getAll();
      req.onsuccess = () => resolve(req.result as StoredCampus[]); req.onerror = () => reject(req.error);
    });
    const result: LocalCampus[] = [];
    for (const row of rows) {
      const value = await this.cipher.decrypt(row.payload, row.context);
      const campus = normalizeCampus(value);
      if (campus) result.push(campus);
    }
    return result;
  }
  async academicYears(): Promise<LocalAcademicYear[]> {
    const db = await this.open();
    const rows = await new Promise<StoredAcademicYear[]>((resolve, reject) => {
      const req = db.transaction("academic-years", "readonly").objectStore("academic-years").getAll();
      req.onsuccess = () => resolve(req.result as StoredAcademicYear[]); req.onerror = () => reject(req.error);
    });
    const result: LocalAcademicYear[] = [];
    for (const row of rows) {
      const value = await this.cipher.decrypt(row.payload, row.context);
      const year = normalizeAcademicYear(value);
      if (year) result.push(year);
    }
    return result;
  }
  async enrollments(): Promise<LocalEnrollment[]> {
    const db = await this.open();
    const rows = await new Promise<StoredEnrollment[]>((resolve,reject) => {
      const req = db.transaction("enrollments","readonly").objectStore("enrollments").getAll();
      req.onsuccess = () => resolve(req.result as StoredEnrollment[]); req.onerror = () => reject(req.error);
    });
    const result: LocalEnrollment[] = [];
    for (const row of rows) {
      const value = await this.cipher.decrypt(row.payload,row.context);
      const enrollment = normalizeEnrollment(value);
      if (enrollment) result.push(enrollment);
    }
    return result;
  }
  async attendanceSheets():Promise<LocalAttendanceSheet[]> {
    const db=await this.open();
    const rows=await new Promise<StoredAttendanceSheet[]>((resolve,reject)=>{const req=db.transaction("attendance-sheets","readonly").objectStore("attendance-sheets").getAll();req.onsuccess=()=>resolve(req.result as StoredAttendanceSheet[]);req.onerror=()=>reject(req.error);});
    const result:LocalAttendanceSheet[]=[];
    for(const row of rows){const value=await this.cipher.decrypt(row.payload,row.context);const sheet=normalizeAttendanceSheet(value);if(sheet)result.push(sheet);}
    return result;
  }
  async upsertAttendanceSheet(sheet:LocalAttendanceSheet):Promise<void> {
    const normalized=normalizeAttendanceSheet(sheet);if(!normalized)throw new Error("Feuille de présence locale invalide.");
    const context=contextForAttendanceSheet(normalized);
    const row:StoredAttendanceSheet={id:normalized.id,version:normalized.syncVersion,context,
      payload:await this.cipher.encrypt(normalized as unknown as Record<string,unknown>,context)};
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction("attendance-sheets","readwrite");tx.objectStore("attendance-sheets").put(row);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  }
  async removeAttendanceSheet(sheetId:string):Promise<void> {
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction("attendance-sheets","readwrite");tx.objectStore("attendance-sheets").delete(sheetId);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  }
  async setAttendanceSyncState(sheetId:string,syncState:"SYNCED"|"CONFLICT"):Promise<void> {
    const stored=(await this.readStoredAttendanceSheets()).find(row=>row.id===sheetId);if(!stored)return;
    const current=normalizeAttendanceSheet(await this.cipher.decrypt(stored.payload,stored.context));if(!current)return;
    await this.upsertAttendanceSheet({...current,syncState});
  }
  async applyAttendanceSnapshot(sheets:LocalAttendanceSheet[],complete:boolean,readable=true,excludedIds:readonly string[]=[]):Promise<void> {
    if(sheets.length>5000||sheets.some(row=>!normalizeAttendanceSheet(row)))throw new Error("Snapshot des présences invalide ou trop volumineux.");
    const local=complete?await this.attendanceSheets():[];
    const merged=new Map<string,LocalAttendanceSheet>();
    for(const row of sheets)merged.set(row.id,{...row,syncState:"SYNCED"});
    if(complete&&readable)for(const row of local)if(!excludedIds.includes(row.id)&&(row.syncState==="PENDING"||row.syncState==="PENDING_DELETE"||row.syncState==="CONFLICT")){const current=merged.get(row.id);if(row.syncState==="PENDING_DELETE"||!current||row.syncVersion>current.syncVersion)merged.set(row.id,row);}
    const encrypted:StoredAttendanceSheet[]=await Promise.all([...merged.values()].map(async sheet=>{const context=contextForAttendanceSheet(sheet);return{id:sheet.id,version:sheet.syncVersion,context,payload:await this.cipher.encrypt(sheet as unknown as Record<string,unknown>,context)};}));
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction(["attendance-sheets","sync-meta"],"readwrite");const store=tx.objectStore("attendance-sheets");store.clear();for(const row of encrypted)store.put(row);const meta=tx.objectStore("sync-meta"),get=meta.get("state");get.onsuccess=()=>meta.put({id:"state",value:{...(get.result?.value??{}),attendanceInitialized:complete,attendanceReadable:readable}});tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  }
  async upsertEnrollment(enrollment:LocalEnrollment):Promise<void> {
    const normalized = normalizeEnrollment(enrollment);
    if (!normalized) throw new Error("Dossier d’inscription local invalide.");
    const context = contextForEnrollment(normalized);
    const row:StoredEnrollment = {
      id: normalized.id, version: normalized.syncVersion, context,
      payload: await this.cipher.encrypt(normalized as unknown as Record<string,unknown>,context),
    };
    const db = await this.open();
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction("enrollments","readwrite");tx.objectStore("enrollments").put(row);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  }
  async setEnrollmentSyncState(enrollmentId:string,syncState:"SYNCED"|"CONFLICT"):Promise<void> {
    const stored = (await this.readStoredEnrollments()).find(row=>row.id===enrollmentId);
    if(!stored)return;
    const current=normalizeEnrollment(await this.cipher.decrypt(stored.payload,stored.context));
    if(!current)return;
    const updated={...current,syncState};
    const context=contextForEnrollment(updated);
    const row:StoredEnrollment={id:updated.id,version:updated.syncVersion,context,
      payload:await this.cipher.encrypt(updated as unknown as Record<string,unknown>,context)};
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction("enrollments","readwrite");tx.objectStore("enrollments").put(row);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  }
  async catalog(): Promise<{classes:LocalSchoolClass[];subjects:LocalSubject[];classSubjects:LocalClassSubject[]}> {
    const db = await this.open();
    const rows = await new Promise<StoredCatalog[]>((resolve,reject) => { const req=db.transaction("school-catalog","readonly").objectStore("school-catalog").getAll(); req.onsuccess=()=>resolve(req.result as StoredCatalog[]); req.onerror=()=>reject(req.error); });
    const result = {classes:[] as LocalSchoolClass[],subjects:[] as LocalSubject[],classSubjects:[] as LocalClassSubject[]};
    for (const row of rows) {
      const value = await this.cipher.decrypt(row.payload,row.context);
      if (row.entityType === "school_class" && normalizeSchoolClass(value)) result.classes.push(value as unknown as LocalSchoolClass);
      else if (row.entityType === "subject" && normalizeSubject(value)) result.subjects.push(value as unknown as LocalSubject);
      else if (row.entityType === "class_subject" && normalizeClassSubject(value)) result.classSubjects.push(value as unknown as LocalClassSubject);
    }
    return result;
  }
  async applyCatalogSnapshot(classes:LocalSchoolClass[],subjects:LocalSubject[],classSubjects:LocalClassSubject[],catalogComplete = true):Promise<void> {
    if(classes.length>5000||subjects.length>5000||classSubjects.length>5000||classes.some(x=>!normalizeSchoolClass(x))||subjects.some(x=>!normalizeSubject(x))||classSubjects.some(x=>!normalizeClassSubject(x))) throw new Error("Snapshot du catalogue scolaire invalide ou trop volumineux.");
    const rows:StoredCatalog[]=[];
    const add=async(entityType:StoredCatalog["entityType"],entityId:string,version:number,value:Record<string,unknown>)=>{const context={idempotencyKey:entityType+":"+entityId,aggregateType:entityType,aggregateId:entityId,sequence:version,baseVersion:version-1};rows.push({id:entityType+":"+entityId,entityType,entityId,version,context,payload:await this.cipher.encrypt(value,context)});};
    for(const row of classes) await add("school_class",row.id,row.syncVersion,row as unknown as Record<string,unknown>);
    for(const row of subjects) await add("subject",row.id,row.syncVersion,row as unknown as Record<string,unknown>);
    for(const row of classSubjects) await add("class_subject",[row.schoolClassId,row.academicYearId,row.subjectId].join(":"),row.syncVersion,row as unknown as Record<string,unknown>);
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction(["school-catalog","sync-meta"],"readwrite");const store=tx.objectStore("school-catalog");store.clear();for(const row of rows)store.put(row);const meta=tx.objectStore("sync-meta"),get=meta.get("state");get.onsuccess=()=>meta.put({id:"state",value:{...(get.result?.value??{}),catalogInitialized:catalogComplete}});tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  }
  async upsertStudent(student: LocalStudent): Promise<void> {
    if (!isStudent(student)) throw new Error("Dossier élève local invalide.");
    const context = contextFor(student);
    const row: StoredStudent = {
      id: student.id,
      version: student.syncVersion,
      context,
      payload: await this.cipher.encrypt(student as unknown as Record<string, unknown>, context),
    };
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("students", "readwrite");
      tx.objectStore("students").put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async removeStudent(studentId: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("students", "readwrite");
      tx.objectStore("students").delete(studentId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async removeCampus(campusId: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("campuses", "readwrite");
      tx.objectStore("campuses").delete(campusId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async applySnapshot(students: LocalStudent[], cursor: string, campuses: LocalCampus[] = [], academicYears: LocalAcademicYear[] = [], classes: LocalSchoolClass[] = [], subjects: LocalSubject[] = [], classSubjects: LocalClassSubject[] = [], catalogComplete = true, enrollments: LocalEnrollment[] = [], attendanceSheets:LocalAttendanceSheet[] = [], attendanceReadable=false): Promise<void> {
    if (students.length > 5000 || students.some(s => !isStudent(s)) || campuses.length > 5000 || campuses.some(c => !normalizeCampus(c)) || academicYears.length > 5000 || academicYears.some(y => !normalizeAcademicYear(y)) || classes.length > 5000 || classes.some(y => !normalizeSchoolClass(y)) || subjects.length > 5000 || subjects.some(y => !normalizeSubject(y)) || classSubjects.length > 5000 || classSubjects.some(y => !normalizeClassSubject(y)) || enrollments.length > 5000 || enrollments.some(y => !normalizeEnrollment(y)) || attendanceSheets.length > 5000 || attendanceSheets.some(y => !normalizeAttendanceSheet(y))) throw new Error("Snapshot initial invalide ou trop volumineux.");
    const encrypted = await Promise.all(students.map(async student => ({
      id: student.id, version: student.syncVersion, context: contextFor(student),
      payload: await this.cipher.encrypt(student as unknown as Record<string, unknown>, contextFor(student)),
    } satisfies StoredStudent)));
    const encryptedCampuses = await Promise.all(campuses.map(async campus => ({
      id: campus.id, version: campus.syncVersion, context: contextForCampus(campus),
      payload: await this.cipher.encrypt(campus as unknown as Record<string, unknown>, contextForCampus(campus)),
    } satisfies StoredCampus)));
    const encryptedAcademicYears = await Promise.all(academicYears.map(async year => ({
      id: year.id, version: year.syncVersion, context: contextForAcademicYear(year),
      payload: await this.cipher.encrypt(year as unknown as Record<string, unknown>, contextForAcademicYear(year)),
    } satisfies StoredAcademicYear)));
    const encryptedEnrollments: StoredEnrollment[] = await Promise.all(enrollments.map(async enrollment => ({
      id: enrollment.id, version: enrollment.syncVersion, context: contextForEnrollment(enrollment),
      payload: await this.cipher.encrypt(enrollment as unknown as Record<string,unknown>, contextForEnrollment(enrollment)),
    } satisfies StoredEnrollment)));
    const encryptedAttendanceSheets:StoredAttendanceSheet[] = await Promise.all(attendanceSheets.map(async sheet=>{const normalized={...sheet,syncState:"SYNCED" as const};const context=contextForAttendanceSheet(normalized);return{id:normalized.id,version:normalized.syncVersion,context,payload:await this.cipher.encrypt(normalized as unknown as Record<string,unknown>,context)};}));
    const encryptedCatalog: StoredCatalog[] = [];
    const addCatalog = async (entityType: StoredCatalog["entityType"], entityId: string, version: number, value: Record<string, unknown>) => {
      const context = { idempotencyKey: entityType + ":" + entityId, aggregateType: entityType, aggregateId: entityId, sequence: version, baseVersion: version - 1 };
      encryptedCatalog.push({ id: entityType + ":" + entityId, entityType, entityId, version, context, payload: await this.cipher.encrypt(value, context) });
    };
    for (const row of classes) await addCatalog("school_class", row.id, row.syncVersion, row as unknown as Record<string, unknown>);
    for (const row of subjects) await addCatalog("subject", row.id, row.syncVersion, row as unknown as Record<string, unknown>);
    for (const row of classSubjects) await addCatalog("class_subject", [row.schoolClassId,row.academicYearId,row.subjectId].join(":"), row.syncVersion, row as unknown as Record<string, unknown>);
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["students", "campuses", "academic-years", "school-catalog", "enrollments", "attendance-sheets", "assessments", "sync-meta"], "readwrite");
      const store = tx.objectStore("students"); store.clear();
      for (const row of encrypted) store.put(row);
      const campusStore = tx.objectStore("campuses"); campusStore.clear();
      for (const row of encryptedCampuses) campusStore.put(row);
      const academicYearStore = tx.objectStore("academic-years"); academicYearStore.clear();
      for (const row of encryptedAcademicYears) academicYearStore.put(row);
      const catalogStore = tx.objectStore("school-catalog"); catalogStore.clear(); for (const row of encryptedCatalog) catalogStore.put(row);
      const enrollmentStore = tx.objectStore("enrollments"); enrollmentStore.clear(); for (const row of encryptedEnrollments) enrollmentStore.put(row);
      const attendanceStore = tx.objectStore("attendance-sheets"); attendanceStore.clear(); for (const row of encryptedAttendanceSheets) attendanceStore.put(row);
      const meta = tx.objectStore("sync-meta");
      const get = meta.get("state");
      get.onsuccess = () => meta.put({ id: "state", value: { ...(get.result?.value ?? {}), cursor, initialized: true, academicYearsInitialized: true, catalogInitialized: catalogComplete, attendanceInitialized:true, attendanceReadable } });
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  }
  async applyEnrollmentSnapshot(enrollments: LocalEnrollment[], complete: boolean, excludedIds: readonly string[] = []): Promise<void> {
    if (enrollments.length > 5000 || enrollments.some(row => !normalizeEnrollment(row))) throw new Error("Snapshot des inscriptions invalide ou trop volumineux.");
    const localRows = complete ? await this.enrollments() : [];
    const mergedRows = mergeEnrollmentSnapshotRows(enrollments, localRows, complete, excludedIds);
    const encrypted: StoredEnrollment[] = await Promise.all(mergedRows.map(async enrollment => ({
      id: enrollment.id, version: enrollment.syncVersion, context: contextForEnrollment(enrollment),
      payload: await this.cipher.encrypt(enrollment as unknown as Record<string,unknown>, contextForEnrollment(enrollment)),
    } satisfies StoredEnrollment)));
    const db = await this.open();
    await new Promise<void>((resolve,reject)=>{
      const tx = db.transaction(["enrollments","sync-meta"],"readwrite");
      const store = tx.objectStore("enrollments"); store.clear(); for (const row of encrypted) store.put(row);
      const meta = tx.objectStore("sync-meta"); const get = meta.get("state");
      get.onsuccess = () => meta.put({id:"state",value:{...(get.result?.value??{}),enrollmentsInitialized:complete}});
      tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error);
    });
  }
  async applyAcademicYearSnapshot(academicYears: LocalAcademicYear[]): Promise<void> {
    if (academicYears.length > 5000 || academicYears.some(year => !normalizeAcademicYear(year))) {
      throw new Error("Snapshot des années académiques invalide ou trop volumineux.");
    }
    const encrypted = await Promise.all(academicYears.map(async year => ({
      id: year.id, version: year.syncVersion, context: contextForAcademicYear(year),
      payload: await this.cipher.encrypt(year as unknown as Record<string, unknown>, contextForAcademicYear(year)),
    } satisfies StoredAcademicYear)));
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["academic-years", "sync-meta"], "readwrite");
      const store = tx.objectStore("academic-years"); store.clear();
      for (const row of encrypted) store.put(row);
      const meta = tx.objectStore("sync-meta");
      const get = meta.get("state");
      get.onsuccess = () => meta.put({ id: "state", value: { ...(get.result?.value ?? {}), academicYearsInitialized: true } });
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  }

  async assessments(): Promise<LocalAssessment[]> {
    const db = await this.open();
    const rows = await new Promise<StoredAssessment[]>((resolve,reject) => {
      const req = db.transaction("assessments","readonly").objectStore("assessments").getAll();
      req.onsuccess = () => resolve(req.result as StoredAssessment[]); req.onerror = () => reject(req.error);
    });
    const result: LocalAssessment[] = [];
    for (const row of rows) {
      const value = normalizeAssessment(await this.cipher.decrypt(row.payload,row.context));
      if (value) result.push(value);
    }
    return result;
  }
  async upsertAssessment(value: LocalAssessment): Promise<void> {
    const normalized = normalizeAssessment(value);
    if (!normalized) throw new Error("Évaluation locale invalide.");
    const context = contextForAssessment(normalized);
    const row: StoredAssessment = { id: normalized.assessment.id, version: normalized.assessment.syncVersion, context,
      payload: await this.cipher.encrypt(normalized as unknown as Record<string,unknown>,context) };
    const db = await this.open();
    await new Promise<void>((resolve,reject) => {
      const tx = db.transaction("assessments","readwrite"); tx.objectStore("assessments").put(row);
      tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error);
    });
  }
  async setAssessmentSyncState(assessmentId:string,syncState:"SYNCED"|"CONFLICT"):Promise<void> {
    const current=(await this.assessments()).find(row=>row.assessment.id===assessmentId);
    if(current) await this.upsertAssessment({...current,syncState});
  }
  async applyAssessmentSnapshot(values:LocalAssessment[],complete:boolean,readable=true,excludedIds:readonly string[]=[]):Promise<void> {
    if(values.length>5000||values.some(value=>!normalizeAssessment(value)))throw new Error("Snapshot des évaluations invalide ou trop volumineux.");
    const local=complete?await this.assessments():[];
    const merged=new Map<string,LocalAssessment>();
    for(const value of values){const normalized=normalizeAssessment(value)!;merged.set(normalized.assessment.id,{...normalized,syncState:"SYNCED"});}
    if(complete&&readable)for(const value of local){
      const id=value.assessment.id;
      if(excludedIds.includes(id)||(value.syncState!=="PENDING"&&value.syncState!=="CONFLICT"))continue;
      const server=merged.get(id);
      if(!server||value.assessment.syncVersion>server.assessment.syncVersion)merged.set(id,value);
    }
    const encrypted:StoredAssessment[]=await Promise.all([...merged.values()].map(async value=>{
      const context=contextForAssessment(value);
      return {id:value.assessment.id,version:value.assessment.syncVersion,context,
        payload:await this.cipher.encrypt(value as unknown as Record<string,unknown>,context)};
    }));
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(["assessments","sync-meta"],"readwrite");
      const store=tx.objectStore("assessments");store.clear();for(const row of encrypted)store.put(row);
      const meta=tx.objectStore("sync-meta"),get=meta.get("state");
      get.onsuccess=()=>meta.put({id:"state",value:{...(get.result?.value??{}),assessmentInitialized:complete,assessmentReadable:readable}});
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    });
  }

  async reportCards():Promise<LocalReportCard[]> {
    const rows=await this.readStoredReportCards();
    const result:LocalReportCard[]=[];
    for(const row of rows){const value=normalizeReportCard(await this.cipher.decrypt(row.payload,row.context));if(value)result.push(value);}
    return result;
  }
  async applyReportCardSnapshot(values:LocalReportCard[],complete:boolean,readable=true):Promise<void> {
    if(values.length>5000||values.some(value=>!normalizeReportCard(value)))throw new Error("Snapshot des bulletins invalide ou trop volumineux.");
    const encrypted:StoredReportCard[]=await Promise.all((readable?values:[]).map(async value=>{
      const normalized=normalizeReportCard(value)!;const context=contextForReportCard(normalized);
      return {id:normalized.reportCard.id,version:normalized.reportCard.syncVersion,context,
        payload:await this.cipher.encrypt(normalized as unknown as Record<string,unknown>,context)};
    }));
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(readable?["report-cards","sync-meta"]:["report-cards","report-card-staging","sync-meta"],"readwrite");
      const store=tx.objectStore("report-cards");
      if(complete||!readable)store.clear();
      if(!readable)tx.objectStore("report-card-staging").clear();
      for(const row of encrypted)store.put(row);
      const meta=tx.objectStore("sync-meta"),get=meta.get("state");
      get.onsuccess=()=>meta.put({id:"state",value:{...(get.result?.value??{}),reportCardsInitialized:complete,reportCardsReadable:readable,reportCardsSnapshotInProgress:readable?get.result?.value?.reportCardsSnapshotInProgress:false,reportCardsSnapshotPageCursor:readable?get.result?.value?.reportCardsSnapshotPageCursor:null,reportCardsSnapshotHighWaterCursor:readable?get.result?.value?.reportCardsSnapshotHighWaterCursor:null}});
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    });
  }

  async beginReportCardSnapshot():Promise<void> {
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(["report-card-staging","sync-meta"],"readwrite");
      tx.objectStore("report-card-staging").clear();
      const meta=tx.objectStore("sync-meta"),get=meta.get("state");
      get.onsuccess=()=>meta.put({id:"state",value:{...(get.result?.value??{}),reportCardsSnapshotInProgress:true,reportCardsSnapshotPageCursor:null,reportCardsSnapshotHighWaterCursor:null}});
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    });
  }
  async appendReportCardSnapshotPage(cards:LocalReportCard[],nextPageCursor:string|null,snapshotCursor:string):Promise<void> {
    if(cards.length>200||cards.some(card=>!normalizeReportCard(card))||typeof snapshotCursor!=="string"||!snapshotCursor)
      throw new Error("Page de snapshot des bulletins invalide.");
    const encrypted:StoredReportCard[]=await Promise.all(cards.map(async value=>{
      const normalized=normalizeReportCard(value)!;const context=contextForReportCard(normalized);
      return{id:normalized.reportCard.id,version:normalized.reportCard.syncVersion,context,
        payload:await this.cipher.encrypt(normalized as unknown as Record<string,unknown>,context)};
    }));
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(["report-card-staging","sync-meta"],"readwrite");
      const staging=tx.objectStore("report-card-staging");
      for(const row of encrypted)staging.put(row);
      const meta=tx.objectStore("sync-meta"),get=meta.get("state");
      get.onsuccess=()=>{
        const state=(get.result?.value??{}) as ClientState;
        if(state.reportCardsSnapshotHighWaterCursor&&state.reportCardsSnapshotHighWaterCursor!==snapshotCursor){tx.abort();return;}
        meta.put({id:"state",value:{...state,reportCardsSnapshotInProgress:true,
          reportCardsSnapshotPageCursor:nextPageCursor,reportCardsSnapshotHighWaterCursor:snapshotCursor}});
      };
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error??new Error("Écriture du staging des bulletins interrompue."));
    });
  }
  async commitReportCardSnapshot():Promise<void> {
    const db=await this.open();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(["report-cards","report-card-staging","sync-meta"],"readwrite");
      const target=tx.objectStore("report-cards"),staging=tx.objectStore("report-card-staging"),meta=tx.objectStore("sync-meta");
      target.clear();
      const cursor=staging.openCursor();
      cursor.onsuccess=()=>{
        const current=cursor.result;
        if(current) {
          target.put(current.value as StoredReportCard);
          current.continue();
          return;
        }
        const stateRequest=meta.get("state");
        stateRequest.onsuccess=()=>{
          const state=(stateRequest.result?.value??{}) as ClientState;
          if(!state.reportCardsSnapshotInProgress||!state.reportCardsSnapshotHighWaterCursor){tx.abort();return;}
          staging.clear();
          meta.put({id:"state",value:{...state,
            reportCardsInitialized:true,reportCardsReadable:true,reportCardsSnapshotInProgress:false,
            reportCardsSnapshotPageCursor:null,reportCardsSnapshotHighWaterCursor:null}});
        };
      };
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error??new Error("Promotion du snapshot des bulletins interrompue."));
    });
  }

  async applyChanges(changes: SyncChange[], cursor: string): Promise<void> {
    const current = new Map((await this.readStored()).map(row => [row.id, row]));
    const enrollmentCurrent = new Map((await this.readStoredEnrollments()).map(row => [row.id,row]));
    const attendanceCurrent = new Map((await this.attendanceSheets()).map(row => [row.id,{version:row.syncVersion,syncState:row.syncState}]));
    const assessmentCurrent = new Map((await this.readStoredAssessments()).map(row => [row.id,row]));
    const reportCardCurrent = new Map((await this.readStoredReportCards()).map(row => [row.id,row]));
    const campusCurrent = new Map((await this.readStoredCampuses()).map(row => [row.id, row]));
    const academicYearCurrent = new Map((await this.readStoredAcademicYears()).map(row => [row.id, row]));
    const writes: StoredStudent[] = []; const deletes: string[] = [];
    const campusWrites: StoredCampus[] = []; const campusDeletes: string[] = [];
    const academicYearWrites: StoredAcademicYear[] = []; const academicYearDeletes: string[] = [];
    const catalogCurrent = new Map((await this.readStoredCatalog()).map(row => [row.id,row]));
    const catalogWrites: StoredCatalog[] = []; const catalogDeletes: string[] = [];
    const enrollmentWrites: StoredEnrollment[] = []; const enrollmentDeletes: string[] = [];
    const attendanceWrites:StoredAttendanceSheet[]=[];
    const attendanceDeletes:string[]=[];
    const assessmentWrites:StoredAssessment[]=[];
    const reportCardWrites:StoredReportCard[]=[];
    for (const change of changes) {
      if (!Number.isSafeInteger(change.changeVersion) || change.changeVersion < 1) throw new Error("Événement de synchronisation invalide; curseur conservé.");

      if(change.entityType==="report_card") {
        const existing=reportCardCurrent.get(change.entityId);
        if(existing&&existing.version>=change.changeVersion)continue;
        const value=normalizeReportCard(change.data?.reportCard);
        if(!value||value.reportCard.id!==change.entityId||value.reportCard.syncVersion!==change.changeVersion)
          throw new Error("Donnée de bulletin invalide; curseur conservé.");
        const context=contextForReportCard(value);
        reportCardWrites.push({id:value.reportCard.id,version:value.reportCard.syncVersion,context,
          payload:await this.cipher.encrypt(value as unknown as Record<string,unknown>,context)});
        continue;
      }
      if (change.entityType === "assessment") {
        const existing = assessmentCurrent.get(change.entityId);
        if (existing && existing.version > change.changeVersion) continue;
        const value = normalizeAssessment(change.data?.assessment);
        if (!value || value.assessment.id !== change.entityId || value.assessment.syncVersion !== change.changeVersion) {
          throw new Error("Donnée d’évaluation invalide; curseur conservé.");
        }
        const synced = { ...value, syncState: "SYNCED" as const };
        const context = contextForAssessment(synced);
        assessmentWrites.push({ id: synced.assessment.id, version: synced.assessment.syncVersion, context,
          payload: await this.cipher.encrypt(synced as unknown as Record<string,unknown>,context) });
        continue;
      }
      if (change.entityType === "attendance_sheet") {
        const existing=attendanceCurrent.get(change.entityId);
        // Keep a blocked local operation visible until the user resolves it against a fresh snapshot.
        if(existing?.syncState==="CONFLICT")continue;
        if(change.data?.tombstone) {
          if(existing&&existing.version>=change.changeVersion)continue;
          if(change.data.tombstone.id!==change.entityId||change.data.tombstone.version!==change.changeVersion||
            typeof change.data.tombstone.deletedAt!=="string"||Number.isNaN(Date.parse(change.data.tombstone.deletedAt))||
            new Date(change.data.tombstone.deletedAt).toISOString()!==change.data.tombstone.deletedAt)
            throw new Error("Suppression de feuille de présence invalide; curseur conservé.");
          attendanceDeletes.push(change.entityId);
        } else if(change.data?.attendanceSheet&&normalizeAttendanceSheet(change.data.attendanceSheet)&&
          change.data.attendanceSheet.id===change.entityId&&change.data.attendanceSheet.syncVersion===change.changeVersion){
          // A matching server version acknowledges a queued CREATE/UPDATE.
          // Do not leave the local row PENDING after its outbox entry is accepted.
          if(existing&&(existing.version>change.changeVersion||existing.syncState==="PENDING_DELETE"))continue;
          const sheet={...change.data.attendanceSheet,syncState:"SYNCED" as const};
          const context=contextForAttendanceSheet(sheet);
          attendanceWrites.push({id:sheet.id,version:sheet.syncVersion,context,
            payload:await this.cipher.encrypt(sheet as unknown as Record<string,unknown>,context)});
        } else throw new Error("Donnée de feuille de présence invalide; curseur conservé.");
        continue;
      }
      if (change.entityType === "student_enrollment") {
        const existing = enrollmentCurrent.get(change.entityId);
        if (existing && existing.version > change.changeVersion) continue;
        if (change.data?.tombstone) {
          if (change.data.tombstone.id === change.entityId && change.data.tombstone.version === change.changeVersion) enrollmentDeletes.push(change.entityId);
          else throw new Error("Suppression d’inscription invalide; curseur conservé.");
        } else if (change.data?.enrollment && normalizeEnrollment(change.data.enrollment) &&
            change.data.enrollment.id === change.entityId && change.data.enrollment.syncVersion === change.changeVersion) {
          const enrollment = { ...change.data.enrollment, syncState: "SYNCED" as const }; const context = contextForEnrollment(enrollment);
          enrollmentWrites.push({ id: enrollment.id, version: enrollment.syncVersion, context,
            payload: await this.cipher.encrypt(enrollment as unknown as Record<string,unknown>,context) });
        } else throw new Error("Donnée d’inscription invalide; curseur conservé.");
        continue;
      }
      if (change.entityType === "academic_year") {
        const existingYear = academicYearCurrent.get(change.entityId);
        if (existingYear && existingYear.version >= change.changeVersion) continue;
        if (change.data?.tombstone) {
          if (change.data.tombstone.id === change.entityId && change.data.tombstone.version === change.changeVersion) academicYearDeletes.push(change.entityId);
          else throw new Error("Suppression d’année académique invalide; curseur conservé.");
        } else if (change.data?.academicYear && normalizeAcademicYear(change.data.academicYear) && change.data.academicYear.id === change.entityId && change.data.academicYear.syncVersion === change.changeVersion) {
          const year = change.data.academicYear; const context = contextForAcademicYear(year);
          academicYearWrites.push({ id: year.id, version: year.syncVersion, context,
            payload: await this.cipher.encrypt(year as unknown as Record<string, unknown>, context) });
        } else throw new Error("Donnée d’année académique invalide; curseur conservé.");
        continue;
      }
      if (change.entityType === "campus") {
        const existingCampus = campusCurrent.get(change.entityId);
        if (existingCampus && existingCampus.version >= change.changeVersion) continue;
        if (change.data?.tombstone) {
          if (change.data.tombstone.id === change.entityId && change.data.tombstone.version === change.changeVersion) campusDeletes.push(change.entityId);
          else throw new Error("Suppression de campus invalide; curseur conservé.");
        } else if (change.data?.campus && normalizeCampus(change.data.campus) && change.data.campus.id === change.entityId && change.data.campus.syncVersion === change.changeVersion) {
          const campus = change.data.campus; const context = contextForCampus(campus);
          campusWrites.push({ id: campus.id, version: campus.syncVersion, context,
            payload: await this.cipher.encrypt(campus as unknown as Record<string, unknown>, context) });
        } else throw new Error("Donnée campus invalide; curseur conservé.");
        continue;
      }
      if (change.entityType === "school_class" || change.entityType === "subject" || change.entityType === "class_subject") {
        const catalogId = change.entityType + ":" + change.entityId;
        const existing = catalogCurrent.get(catalogId);
        if (existing && existing.version >= change.changeVersion) continue;
        if (change.data?.tombstone) {
          if (change.data.tombstone.id === change.entityId && change.data.tombstone.version === change.changeVersion) catalogDeletes.push(catalogId);
          else throw new Error("Tombstone du catalogue scolaire invalide; curseur conservé.");
        } else {
          const value = change.entityType === "school_class" ? change.data?.schoolClass : change.entityType === "subject" ? change.data?.subject : change.data?.classSubject;
          const valid = change.entityType === "school_class" ? normalizeSchoolClass(value) : change.entityType === "subject" ? normalizeSubject(value) : normalizeClassSubject(value);
          const expectedId = change.entityType === "class_subject" && value && typeof value === "object"
            ? [(value as LocalClassSubject).schoolClassId,(value as LocalClassSubject).academicYearId,(value as LocalClassSubject).subjectId].join(":")
            : (value as {id?:string}|undefined)?.id;
          if (!value || !valid || expectedId !== change.entityId || (value as {syncVersion:number}).syncVersion !== change.changeVersion) throw new Error("Donnée du catalogue scolaire invalide; curseur conservé.");
          // Bind class-subject encryption to stable UUIDs rather than its composite entity key.
          const classSubject = change.entityType === "class_subject" ? value as LocalClassSubject : null;
          const context = {
            idempotencyKey: classSubject?.subjectId ?? change.entityId,
            aggregateType: change.entityType,
            aggregateId: classSubject?.schoolClassId ?? change.entityId,
            sequence: change.changeVersion,
            baseVersion: change.changeVersion - 1,
          };
          catalogWrites.push({id:catalogId,entityType:change.entityType,entityId:change.entityId,version:change.changeVersion,context,payload:await this.cipher.encrypt(value as unknown as Record<string,unknown>,context)});
        }
        continue;
      }
      if (change.entityType !== "student") throw new Error("Type d’entité non pris en charge; curseur conservé.");
      const existing = current.get(change.entityId);
      if (existing && existing.version >= change.changeVersion) continue;
      if (change.data?.tombstone) {
        if (change.data.tombstone.id === change.entityId && change.data.tombstone.version === change.changeVersion) deletes.push(change.entityId);
      } else if (change.data?.student && isStudent(change.data.student) &&
          change.data.student.id === change.entityId && change.data.student.syncVersion === change.changeVersion) {
        const student = change.data.student; const context = contextFor(student);
        writes.push({ id: student.id, version: student.syncVersion, context,
          payload: await this.cipher.encrypt(student as unknown as Record<string, unknown>, context) });
      } else throw new Error("Donnée élève invalide; curseur conservé.");
    }
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["students", "campuses", "academic-years", "school-catalog", "enrollments", "attendance-sheets", "assessments", "report-cards", "sync-meta"], "readwrite");
      const store = tx.objectStore("students");
      for (const id of deletes) store.delete(id);
      for (const row of writes) store.put(row);
      const campusStore = tx.objectStore("campuses");
      for (const id of campusDeletes) campusStore.delete(id);
      for (const row of campusWrites) campusStore.put(row);
      const academicYearStore = tx.objectStore("academic-years");
      for (const id of academicYearDeletes) academicYearStore.delete(id);
      for (const row of academicYearWrites) academicYearStore.put(row);
      const catalogStore = tx.objectStore("school-catalog");
      for (const id of catalogDeletes) catalogStore.delete(id);
      for (const row of catalogWrites) catalogStore.put(row);
      const enrollmentStore = tx.objectStore("enrollments");
      for (const id of enrollmentDeletes) enrollmentStore.delete(id);
      for (const row of enrollmentWrites) enrollmentStore.put(row);
      const attendanceStore=tx.objectStore("attendance-sheets");
      for(const id of attendanceDeletes)attendanceStore.delete(id);
      for(const row of attendanceWrites)attendanceStore.put(row);
      const assessmentStore=tx.objectStore("assessments");
      for(const row of assessmentWrites)assessmentStore.put(row);
      const reportCardStore=tx.objectStore("report-cards");
      for(const row of reportCardWrites)reportCardStore.put(row);
      const meta = tx.objectStore("sync-meta");
      const get = meta.get("state");
      get.onsuccess = () => meta.put({ id: "state", value: { ...(get.result?.value ?? {}), cursor } });
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  }

  private async readStoredReportCards():Promise<StoredReportCard[]> {
    const db=await this.open();
    return new Promise((resolve,reject)=>{const req=db.transaction("report-cards","readonly").objectStore("report-cards").getAll();req.onsuccess=()=>resolve(req.result as StoredReportCard[]);req.onerror=()=>reject(req.error);});
  }
  private async readStoredAssessments():Promise<StoredAssessment[]> {
    const db=await this.open();
    return new Promise((resolve,reject)=>{const req=db.transaction("assessments","readonly").objectStore("assessments").getAll();req.onsuccess=()=>resolve(req.result as StoredAssessment[]);req.onerror=()=>reject(req.error);});
  }
  private async readStoredAttendanceSheets():Promise<StoredAttendanceSheet[]> {
    const db=await this.open();
    return new Promise((resolve,reject)=>{const req=db.transaction("attendance-sheets","readonly").objectStore("attendance-sheets").getAll();req.onsuccess=()=>resolve(req.result as StoredAttendanceSheet[]);req.onerror=()=>reject(req.error);});
  }
  private async readStoredEnrollments(): Promise<StoredEnrollment[]> {
    const db = await this.open();
    return new Promise((resolve,reject)=>{const req=db.transaction("enrollments","readonly").objectStore("enrollments").getAll();req.onsuccess=()=>resolve(req.result as StoredEnrollment[]);req.onerror=()=>reject(req.error);});
  }
  private async readStoredCatalog(): Promise<StoredCatalog[]> {
    const db = await this.open();
    return new Promise((resolve,reject)=>{const req=db.transaction("school-catalog","readonly").objectStore("school-catalog").getAll();req.onsuccess=()=>resolve(req.result as StoredCatalog[]);req.onerror=()=>reject(req.error);});
  }
  private async readStoredAcademicYears(): Promise<StoredAcademicYear[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction("academic-years", "readonly").objectStore("academic-years").getAll();
      req.onsuccess = () => resolve(req.result as StoredAcademicYear[]); req.onerror = () => reject(req.error);
    });
  }
  private async readStoredCampuses(): Promise<StoredCampus[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction("campuses", "readonly").objectStore("campuses").getAll();
      req.onsuccess = () => resolve(req.result as StoredCampus[]); req.onerror = () => reject(req.error);
    });
  }
  private async readStored(): Promise<StoredStudent[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction("students", "readonly").objectStore("students").getAll();
      req.onsuccess = () => resolve(req.result as StoredStudent[]); req.onerror = () => reject(req.error);
    });
  }
}

export function syncDatabaseNameFor(organizationId: string, membershipId: string): string {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(organizationId) || !uuid.test(membershipId)) {
    throw new Error("Identité d'établissement ou d'adhésion invalide.");
  }
  return "klarysmart-sync-" + organizationId.toLowerCase() + "-" + membershipId.toLowerCase();
}

export interface RememberedSyncScope { organizationId: string; membershipId: string }
const SYNC_SCOPE_STORAGE_KEY = "klarysmart.sync.scope.v1";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function rememberSyncScope(storage: Pick<Storage, "setItem">, organizationId: string, membershipId: string): void {
  syncDatabaseNameFor(organizationId, membershipId);
  storage.setItem(SYNC_SCOPE_STORAGE_KEY, JSON.stringify({ organizationId, membershipId }));
}
export function readRememberedSyncScope(storage: Pick<Storage, "getItem">): RememberedSyncScope | null {
  try {
    const raw = storage.getItem(SYNC_SCOPE_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.organizationId !== "string" || typeof value.membershipId !== "string" ||
        !UUID_PATTERN.test(value.organizationId) || !UUID_PATTERN.test(value.membershipId)) return null;
    return { organizationId: value.organizationId, membershipId: value.membershipId };
  } catch { return null; }
}
export function clearRememberedSyncScope(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(SYNC_SCOPE_STORAGE_KEY);
}

export function createScopedPwaSyncClient(
  organizationId: string,
  membershipId: string,
  fetcher: FetchLike = (input, init) => globalThis.fetch(input, init),
): PwaSyncClient {
  const databaseName = syncDatabaseNameFor(organizationId, membershipId);
  const store = new IndexedDbSyncClientStore(indexedDB, globalThis.crypto, databaseName);
  const cipher = new SyncPayloadCipher(
    new IndexedDbDeviceKeyStore(indexedDB, globalThis.crypto, Date.now, databaseName + "-keys"),
    globalThis.crypto,
  );
  const outbox = new SyncOutbox(new IndexedDbSyncQueueStore(indexedDB, databaseName), Date.now, undefined, cipher);
  const guardianCache = createGuardianSnapshotCache(databaseName, indexedDB, globalThis.crypto);
  const timetableCache = new TimetableSnapshotCache(organizationId, membershipId, indexedDB, globalThis.crypto);
  return new PwaSyncClient(store, fetcher, outbox, undefined, guardianCache, timetableCache);
}

export class PwaSyncClient {
  private readonly outbox: SyncOutbox;
  constructor(private readonly store: SyncClientStore,
    private readonly fetcher: FetchLike = (input, init) => globalThis.fetch(input, init),
    outbox?: SyncOutbox, private readonly makeId: () => string = () => crypto.randomUUID(),
    private readonly guardianCache?: GuardianSnapshotCache,
    private readonly timetableCache?: TimetableSnapshotCache) {
    if (outbox) {
      this.outbox = outbox;
    } else {
      const cipher = new SyncPayloadCipher(new IndexedDbDeviceKeyStore());
      this.outbox = new SyncOutbox(new IndexedDbSyncQueueStore(), Date.now, undefined, cipher);
    }
  }
  async syncTimetableSnapshot(): Promise<void> {
    if (!this.timetableCache) throw new Error("TIMETABLE_CACHE_UNAVAILABLE");
    const queued = await this.outbox.entries();
    const retryableDeletes = new Set(queued
      .filter(entry => entry.aggregateType === "timetable_slot" && entry.operationKind === "DELETE" && entry.state !== "BLOCKED")
      .map(entry => entry.aggregateId));
    const cachedSlots = await this.timetableCache.read().catch(() => [] as LocalTimetableSlot[]);
    const resolvableDeletes = cachedSlots
      .filter(slot => slot.syncState === "PENDING_DELETE" && !retryableDeletes.has(slot.id))
      .map(slot => slot.id);
    const state = await this.store.state();
    if (!state?.deviceId) throw new Error("SYNC_DEVICE_REGISTRATION_REQUIRED");
    let snapshot: { slots: LocalTimetableSlot[]; timetableReadable: boolean };
    try {
      snapshot = await this.json<{ slots: LocalTimetableSlot[]; timetableReadable: boolean }>(
        "/api/school/sync/snapshot", { deviceId: state.deviceId, timetableOnly: true });
    } catch (error) {
      if (error instanceof SyncHttpError && (error.status === 401 || error.status === 403)) {
        await this.timetableCache.purge();
      }
      throw error;
    }
    if (snapshot.timetableReadable !== true || !Array.isArray(snapshot.slots)) {
      await this.timetableCache.purge();
      throw new Error("TIMETABLE_READ_PERMISSION_REQUIRED");
    }
    await this.timetableCache.replace(snapshot.slots, { resolvePendingDeletes: resolvableDeletes });
  }
  async localTimetableSlots(): Promise<LocalTimetableSlot[]> {
    if (!this.timetableCache) throw new Error("TIMETABLE_CACHE_UNAVAILABLE");
    return this.timetableCache.read();
  }
  async timetableConflicts(): Promise<Array<{ slot: LocalTimetableSlot; operationKind: "CREATE" | "UPDATE" | "DELETE"; code: string; baseVersion: number }>> {
    if (!this.timetableCache) throw new Error("TIMETABLE_CACHE_UNAVAILABLE");
    const [blocked, slots] = await Promise.all([this.outbox.blockedEntries(), this.timetableCache.read()]);
    const byId = new Map(slots.map(slot => [slot.id, slot]));
    return blocked.filter(entry => entry.aggregateType === "timetable_slot")
      .flatMap(entry => {
        const slot = byId.get(entry.aggregateId);
        return slot ? [{ slot, operationKind: entry.operationKind, code: entry.lastError ?? "TIMETABLE_CONFLICT", baseVersion: entry.baseVersion }] : [];
      });
  }

  async resolveTimetableConflict(slotId: string, choice: "SERVER" | "LOCAL"): Promise<void> {
    if (!this.timetableCache) throw new Error("TIMETABLE_CACHE_UNAVAILABLE");
    const blocked = (await this.outbox.blockedEntries()).filter(entry =>
      entry.aggregateType === "timetable_slot" && entry.aggregateId === slotId);
    if (blocked.length !== 1) throw new Error("TIMETABLE_CONFLICT_NOT_FOUND");
    const operation = blocked[0];
    const local = (await this.timetableCache.read()).find(slot => slot.id === slotId);
    if (!local || local.syncState !== "CONFLICT") throw new Error("TIMETABLE_CONFLICT_CACHE_MISSING");
    const state = await this.store.state();
    if (!state?.deviceId) throw new Error("SYNC_DEVICE_REGISTRATION_REQUIRED");
    const snapshot = await this.json<{ slots: LocalTimetableSlot[]; timetableReadable: boolean }>(
      "/api/school/sync/snapshot", { deviceId: state.deviceId, timetableOnly: true });
    if (snapshot.timetableReadable !== true || !Array.isArray(snapshot.slots))
      throw new Error("TIMETABLE_READ_PERMISSION_REQUIRED");
    const server = snapshot.slots.find(slot => slot.id === slotId);
    if (choice === "LOCAL" && operation.operationKind === "UPDATE" && !server)
      throw new Error("TIMETABLE_SERVER_ROW_MISSING");
    const serverVersion = server?.syncVersion;
    await this.outbox.discardBlockedAggregate("timetable_slot", slotId);
    await this.timetableCache.replace(snapshot.slots, {
      resolvePendingDeletes: [slotId],
      resolveConflicts: [slotId],
    });
    if (choice === "SERVER") return;

    if (operation.operationKind === "DELETE") {
      if (!server) return;
      await this.queueTimetableMutation({ operationKind: "DELETE", slotId, baseVersion: serverVersion! });
      return;
    }
    if (operation.operationKind === "UPDATE") {
      await this.queueTimetableMutation({
        operationKind: "UPDATE", slotId, baseVersion: serverVersion!,
        payload: {
          academicYearId: local.academicYearId, schoolClassId: local.schoolClassId,
          subjectId: local.subjectId, teacherId: local.teacherId, classroomId: local.classroomId,
          weekday: local.weekday, startsAt: local.startsAt, endsAt: local.endsAt,
        },
      });
      return;
    }
    if (server) return;
    const { id: _id, syncVersion: _version, syncState: _syncState, ...localSlot } = local;
    await this.queueTimetableMutation({
      operationKind: "CREATE",
      payload: {
        academicYearId: local.academicYearId, schoolClassId: local.schoolClassId,
        subjectId: local.subjectId, teacherId: local.teacherId, classroomId: local.classroomId,
        weekday: local.weekday, startsAt: local.startsAt, endsAt: local.endsAt,
      },
      localSlot,
    });
  }

  async queueTimetableMutation(input: {
    operationKind: "CREATE" | "UPDATE" | "DELETE";
    slotId?: string;
    baseVersion?: number;
    payload?: Pick<LocalTimetableSlot, "academicYearId" | "schoolClassId" | "subjectId" | "teacherId" | "classroomId" | "weekday" | "startsAt" | "endsAt">;
    localSlot?: Omit<LocalTimetableSlot, "id" | "syncVersion" | "syncState">;
  }): Promise<{ aggregateId: string; sequence: number }> {
    const aggregateId = input.operationKind === "CREATE" ? this.makeId() : input.slotId;
    if (!aggregateId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(aggregateId))
      throw new Error("TIMETABLE_SLOT_ID_INVALID");
    const baseVersion = input.operationKind === "CREATE" ? 0 : input.baseVersion;
    if (!Number.isSafeInteger(baseVersion) || (baseVersion as number) < (input.operationKind === "CREATE" ? 0 : 1))
      throw new Error("TIMETABLE_BASE_VERSION_INVALID");
    const payload = input.operationKind === "DELETE" ? {} : input.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      throw new Error("TIMETABLE_PAYLOAD_REQUIRED");
    const sequence = (baseVersion as number) + 1;
    let previous: LocalTimetableSlot | undefined;
    if (this.timetableCache && (input.operationKind === "UPDATE" || input.operationKind === "DELETE" || input.operationKind === "CREATE")) {
      if (input.operationKind === "UPDATE" || input.operationKind === "DELETE") {
        previous = (await this.timetableCache.read()).find(slot => slot.id === aggregateId);
        if (!previous || previous.syncVersion !== baseVersion || previous.syncState === "PENDING" ||
            previous.syncState === "PENDING_DELETE" || previous.syncState === "CONFLICT") {
          throw new Error("TIMETABLE_LOCAL_VERSION_CONFLICT");
        }
      } else if (!input.localSlot) {
        throw new Error("TIMETABLE_LOCAL_SLOT_REQUIRED");
      }
    }
    const idempotencyKey = this.makeId();
    await this.outbox.enqueue({
      idempotencyKey, aggregateType: "timetable_slot", aggregateId,
      operationKind: input.operationKind, sequence, baseVersion: baseVersion as number,
      payload: payload as unknown as Record<string, unknown>,
    });
    if (this.timetableCache && input.operationKind === "CREATE" && input.localSlot) {
      await this.timetableCache.upsert({ ...input.localSlot, id: aggregateId, syncVersion: sequence, syncState: "PENDING" });
    } else if (this.timetableCache && previous && input.operationKind === "UPDATE" && input.payload) {
      await this.timetableCache.upsert({ ...previous, ...input.payload, syncVersion: sequence, syncState: "PENDING" });
    } else if (this.timetableCache && previous && input.operationKind === "DELETE") {
      // Keep the full row locally until the server confirms the tombstone.
      await this.timetableCache.upsert({ ...previous, syncVersion: sequence, syncState: "PENDING_DELETE" });
    }
    return { aggregateId, sequence };
  }
  async unlockGuardianCache(): Promise<void> {
    if (!this.guardianCache) throw new Error("GUARDIAN_CACHE_UNAVAILABLE");
    const state = await this.store.state();
    if (!state?.initialized || !state.deviceId) throw new Error("SYNC_INITIAL_SNAPSHOT_REQUIRED");
    await this.guardianCache.unlock(state.deviceId);
    if (await this.guardianCache.needsSnapshotToken(state.deviceId)) await this.syncGuardianSnapshot();
  }
  lockGuardianCache(): void { this.guardianCache?.lock(); }
  async localGuardianSnapshot(): Promise<GuardianSnapshot> {
    if (!this.guardianCache) throw new Error("GUARDIAN_CACHE_UNAVAILABLE");
    return this.guardianCache.read();
  }
  async syncGuardianSnapshot(): Promise<void> {
    if (!this.guardianCache) throw new Error("GUARDIAN_CACHE_UNAVAILABLE");
    const state = await this.store.state();
    if (!state?.initialized || !state.deviceId) throw new Error("SYNC_INITIAL_SNAPSHOT_REQUIRED");
    if (!this.guardianCache.isUnlocked) throw new Error("LOCAL_VAULT_LOCKED");
    if (this.guardianCache.boundDeviceId !== state.deviceId) throw new Error("LOCAL_VAULT_DEVICE_MISMATCH");
    // Capture the marker generation before the network request. A concurrent Pull writes
    // a new token; conditional clearing below must not erase that newer requirement.
    const snapshotToken = await this.guardianCache.needsSnapshotToken(state.deviceId);
    const snapshot = await this.json<GuardianSnapshot & { guardiansReadable: boolean }>(
      "/api/school/sync/snapshot", { deviceId: state.deviceId, guardiansOnly: true });
    if (snapshot.guardiansReadable !== true) throw new Error("GUARDIAN_READ_PERMISSION_REQUIRED");
    await this.guardianCache.replace(snapshot);
    if (snapshotToken) await this.guardianCache.clearNeedsSnapshot(state.deviceId, snapshotToken);
  }
  async applyGuardianTombstones(changes: GuardianSyncChange[]): Promise<void> {
    if (!this.guardianCache) throw new Error("GUARDIAN_CACHE_UNAVAILABLE");
    await this.guardianCache.applyTombstones(changes);
  }

  private async json<T>(path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(path, { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
    } catch (error) {
      throw new SyncHttpError(0, "NETWORK_UNAVAILABLE", error, path);
    }
    if (!response.ok) {
      let code = "SYNC_REQUEST_FAILED";
      try { const data = await response.json() as { code?: string }; code = data.code ?? code; } catch { /* non-JSON error */ }
      const retryAfter = response.headers.get("Retry-After");
      let retryAfterMs: number | undefined;
      if (retryAfter) {
        const seconds = Number(retryAfter);
        const dateDelay = Date.parse(retryAfter) - Date.now();
        const parsed = Number.isFinite(seconds) ? seconds * 1_000 : dateDelay;
        if (Number.isFinite(parsed) && parsed > 0) retryAfterMs = Math.min(parsed, 5 * 60_000);
      }
      if (response.status === 403 && code === "DEVICE_REVOKED") {
        const deviceId = body && typeof body === "object" && "deviceId" in body
          ? (body as { deviceId?: unknown }).deviceId : undefined;
        await this.guardianCache?.revoke(typeof deviceId === "string" ? deviceId : undefined);
      }
      throw new SyncHttpError(response.status, code, undefined, path, retryAfterMs);
    }
    return await response.json() as T;
  }
  private async downloadReportCardSnapshot(deviceId:string):Promise<void> {
    const staged=!!(this.store.beginReportCardSnapshot&&this.store.appendReportCardSnapshotPage&&this.store.commitReportCardSnapshot);
    let state=await this.store.state();
    if(staged&&!state?.reportCardsSnapshotInProgress) {
      await this.store.beginReportCardSnapshot!();
      state=await this.store.state();
    }
    if(staged&&state?.reportCardsSnapshotInProgress&&state.reportCardsSnapshotPageCursor===null&&state.reportCardsSnapshotHighWaterCursor) {
      await this.store.commitReportCardSnapshot!();
      return;
    }
    let pageCursor=staged?(state?.reportCardsSnapshotPageCursor??null):null;
    const collected:LocalReportCard[]=[];
    let pages=0, cursorRestarts=0;
    while(true) {
      if(++pages>100000)throw new Error("Pagination du snapshot des bulletins interrompue: nombre de pages anormal.");
      let page:{reportCards:LocalReportCard[];reportCardsReadable:boolean;reportCardsHasMore:boolean;reportCardsNextCursor:string|null;reportCardsSnapshotCursor:string};
      try {
        page=await this.json<{reportCards:LocalReportCard[];reportCardsReadable:boolean;reportCardsHasMore:boolean;reportCardsNextCursor:string|null;reportCardsSnapshotCursor:string}>("/api/school/sync/snapshot",{deviceId,reportCardsOnly:true,reportCardsPagination:true,...(pageCursor?{reportCardsPageCursor:pageCursor}:{})});
      } catch(error) {
        if(staged&&error instanceof SyncHttpError&&error.status===400&&error.code==="REPORT_CARD_SNAPSHOT_CURSOR_INVALID"&&cursorRestarts++===0) {
          await this.store.beginReportCardSnapshot!();
          state=await this.store.state();
          pageCursor=null;
          continue;
        }
        throw error;
      }
      if(!Array.isArray(page.reportCards)||page.reportCards.length>200||page.reportCardsReadable!==true||
        typeof page.reportCardsHasMore!=="boolean"||
        (page.reportCardsNextCursor!==null&&typeof page.reportCardsNextCursor!=="string")||
        typeof page.reportCardsSnapshotCursor!=="string"||!page.reportCardsSnapshotCursor||
        (page.reportCardsHasMore&&(!page.reportCardsNextCursor||page.reportCards.length===0))||
        (!page.reportCardsHasMore&&page.reportCardsNextCursor!==null))
        throw new Error("Page de snapshot des bulletins invalide.");
      if(staged) {
        await this.store.appendReportCardSnapshotPage!(page.reportCards,page.reportCardsNextCursor,page.reportCardsSnapshotCursor);
      } else {
        collected.push(...page.reportCards);
      }
      if(!page.reportCardsHasMore) {
        if(staged)await this.store.commitReportCardSnapshot!();
        else {
          await this.store.applyReportCardSnapshot?.(collected,true,true);
          const latest=await this.store.state();
          if(latest)await this.store.saveState({...latest,reportCardsInitialized:true,reportCardsReadable:true});
        }
        return;
      }
      pageCursor=page.reportCardsNextCursor;
    }
  }

  async localStudents(): Promise<LocalStudent[]> {
    return this.store.students();
  }
  async localCampuses(): Promise<LocalCampus[]> {
    return this.store.campuses();
  }
  async localAcademicYears(): Promise<LocalAcademicYear[]> {
    return this.store.academicYears();
  }
  async localEnrollments(): Promise<LocalEnrollment[]> {
    return this.store.enrollments();
  }
  async localAttendanceSheets():Promise<LocalAttendanceSheet[]> {
    return this.store.attendanceSheets ? this.store.attendanceSheets() : [];
  }

  async localAssessments():Promise<LocalAssessment[]> { return this.store.assessments ? this.store.assessments() : []; }
  async localReportCards():Promise<LocalReportCard[]> { return this.store.reportCards ? this.store.reportCards() : []; }
  async isReportCardsReady():Promise<boolean> {
    const state=await this.store.state();
    return !!state?.initialized&&state.reportCardsInitialized===true&&state.reportCardsReadable===true&&!!this.store.reportCards;
  }
  async isAssessmentReady():Promise<boolean> {
    const state=await this.store.state();
    return !!state?.initialized && state.assessmentInitialized===true && state.assessmentReadable===true && !!this.store.assessments;
  }
  async enqueueAssessmentCreate(input:{schoolClassId:string;academicYearId:string;subjectId:string;title:string;assessmentType:string;period:string;heldOn:string;maxPoints:number;coefficient:number}):Promise<LocalAssessment> {
    const state=await this.store.state();
    if(!state?.initialized||!state.enrollmentsInitialized||state.assessmentInitialized!==true||state.assessmentReadable!==true||
      !this.store.upsertAssessment||!this.store.assessments) throw new Error("SYNC_ASSESSMENT_SNAPSHOT_REQUIRED");
    const catalog=await this.store.catalog();
    const schoolClass=catalog.classes.find(row=>row.id===input.schoolClassId&&row.academicYearId===input.academicYearId);
    if(!schoolClass) throw new Error("CLASS_NOT_AVAILABLE_OFFLINE");
    const year=(await this.store.academicYears()).find(row=>row.id===input.academicYearId&&row.status==="ACTIVE");
    if(!year) throw new Error("ASSESSMENT_ACADEMIC_YEAR_NOT_ACTIVE");
    if(!catalog.classSubjects.some(row=>row.schoolClassId===input.schoolClassId&&row.academicYearId===input.academicYearId&&row.subjectId===input.subjectId))
      throw new Error("ASSESSMENT_SUBJECT_NOT_ASSIGNED");
    const title=input.title.trim(),assessmentType=input.assessmentType.trim(),period=input.period.trim();
    if(title.length<2||title.length>160||assessmentType.length<1||assessmentType.length>40||period.length<1||period.length>40||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.heldOn)||Number.isNaN(Date.parse(input.heldOn))||new Date(input.heldOn+"T00:00:00.000Z").toISOString().slice(0,10)!==input.heldOn||
      !Number.isFinite(input.maxPoints)||input.maxPoints<=0||input.maxPoints>10000||
      !Number.isFinite(input.coefficient)||input.coefficient<=0||input.coefficient>100)
      throw new Error("INVALID_ASSESSMENT_CREATE_PAYLOAD");
    const id=this.makeId(),now=new Date().toISOString();
    const assessment:LocalAssessment={assessment:{id,schoolClassId:input.schoolClassId,academicYearId:input.academicYearId,
      subjectId:input.subjectId,title,assessmentType,period,heldOn:input.heldOn,maxPoints:String(input.maxPoints),
      coefficient:String(input.coefficient),status:"DRAFT",publishedAt:null,syncVersion:1,createdAt:now,updatedAt:now},grades:[],syncState:"PENDING"};
    const payload={academicYearId:input.academicYearId,assessmentType,classId:input.schoolClassId,
      coefficient:input.coefficient,heldOn:input.heldOn,maxPoints:input.maxPoints,period,subjectId:input.subjectId,title};
    if(new TextEncoder().encode(JSON.stringify(payload)).byteLength>16*1024)throw new Error("ASSESSMENT_CREATE_PAYLOAD_TOO_LARGE");
    await this.outbox.enqueue({idempotencyKey:this.makeId(),aggregateType:"assessment",aggregateId:id,
      operationKind:"CREATE",sequence:1,baseVersion:0,payload});
    await this.store.upsertAssessment(assessment);
    return assessment;
  }
  async enqueueAssessmentGrades(assessmentId:string, grades:Array<{enrollmentId:string;points:number;comment?:string|null}>):Promise<LocalAssessment> {
    const state=await this.store.state();
    if(!state?.initialized||!state.enrollmentsInitialized||state.assessmentInitialized!==true||state.assessmentReadable!==true||!this.store.upsertAssessment||!this.store.assessments)
      throw new Error("SYNC_ASSESSMENT_SNAPSHOT_REQUIRED");
    const current=(await this.store.assessments()).find(row=>row.assessment.id===assessmentId);
    if(!current)throw new Error("ASSESSMENT_NOT_AVAILABLE_OFFLINE");
    if(current.assessment.status!=="DRAFT")throw new Error("ASSESSMENT_ALREADY_PUBLISHED");
    if(current.syncState==="CONFLICT")throw new Error("ASSESSMENT_CONFLICT_REQUIRES_RESOLUTION");
    if(!Array.isArray(grades)||grades.length<1||grades.length>500)throw new Error("INVALID_ASSESSMENT_GRADE_SET");
    const classEnrollments=(await this.store.enrollments()).filter(row=>row.schoolClassId===current.assessment.schoolClassId&&row.academicYearId===current.assessment.academicYearId);
    if(classEnrollments.some(row=>row.syncState!=="SYNCED"))throw new Error("ASSESSMENT_ROSTER_NOT_SYNCED");
    const roster=classEnrollments.filter(row=>row.status==="ACTIVE").map(row=>row.id).sort();
    const submitted=grades.map(row=>row.enrollmentId).sort();
    if(roster.length!==submitted.length||roster.some((id,index)=>id!==submitted[index])||new Set(submitted).size!==submitted.length)
      throw new Error("ASSESSMENT_ROSTER_MISMATCH");
    if(grades.some(row=>!Number.isFinite(row.points)||row.points<0||row.points>Number(current.assessment.maxPoints)||(row.comment!==undefined&&row.comment!==null&&(typeof row.comment!=="string"||row.comment.length>500))))
      throw new Error("INVALID_ASSESSMENT_GRADE");
    const now=new Date().toISOString(), nextVersion=current.assessment.syncVersion+1;
    const existing=new Map(current.grades.map(row=>[row.enrollmentId,row]));
    const next:LocalAssessment={assessment:{...current.assessment,syncVersion:nextVersion,updatedAt:now},
      grades:grades.map(row=>({id:existing.get(row.enrollmentId)?.id??this.makeId(),enrollmentId:row.enrollmentId,
        points:String(row.points),comment:row.comment?.trim()||null,syncVersion:nextVersion,updatedAt:now})),syncState:"PENDING"};
    const payload={grades:next.grades.map(({enrollmentId,points,comment})=>({enrollmentId,points:Number(points),comment}))};
    if(new TextEncoder().encode(JSON.stringify(payload)).byteLength>64*1024)throw new Error("ASSESSMENT_GRADE_PAYLOAD_TOO_LARGE");
    await this.outbox.enqueue({idempotencyKey:this.makeId(),aggregateType:"assessment",aggregateId:assessmentId,
      operationKind:"UPDATE",sequence:nextVersion,baseVersion:current.assessment.syncVersion,payload});
    await this.store.upsertAssessment(next);
    return next;
  }
  async resolveAssessmentConflict(assessmentId:string):Promise<LocalAssessment[]> {
    const state=await this.store.state();
    if(!state?.initialized||!state.deviceId||!this.store.applyAssessmentSnapshot||!this.store.assessments)throw new Error("SYNC_INITIAL_SNAPSHOT_REQUIRED");
    const snapshot=await this.json<{assessments:LocalAssessment[];assessmentsReadable:boolean}>("/api/school/sync/snapshot",{deviceId:state.deviceId,assessmentsOnly:true});
    if(!Array.isArray(snapshot.assessments)||snapshot.assessmentsReadable!==true)throw new Error("ASSESSMENT_READ_PERMISSION_REQUIRED");
    await this.outbox.discardBlockedAggregate("assessment",assessmentId);
    await this.store.applyAssessmentSnapshot(snapshot.assessments,true,true,[assessmentId]);
    return this.store.assessments();
  }

  async localSchoolCatalog(): Promise<{classes:LocalSchoolClass[];subjects:LocalSubject[];classSubjects:LocalClassSubject[]}> {
    return this.store.catalog();
  }
  async removeLocalCampus(campusId: string): Promise<void> {
    await this.store.removeCampus(campusId);
  }
  async isInitialized(): Promise<boolean> {
    return !!(await this.store.state())?.initialized;
  }
  async isEnrollmentReady(): Promise<boolean> {
    const state=await this.store.state();
    return !!state?.initialized && state.enrollmentsInitialized === true;
  }
  async isAttendanceReady():Promise<boolean> {
    const state=await this.store.state();
    return !!state?.initialized&&state.enrollmentsInitialized===true&&state.attendanceInitialized===true&&state.attendanceReadable===true&&!!this.store.attendanceSheets;
  }
  async enqueueAttendanceSheet(input:{id?:string;schoolClassId:string;attendanceDate:string;records:LocalAttendanceRecord[];operationKind:"CREATE"|"UPDATE"}):Promise<LocalAttendanceSheet> {
    const state=await this.store.state();
    if(!this.store.upsertAttendanceSheet||!this.store.attendanceSheets)throw new Error("SYNC_ATTENDANCE_STORAGE_UNAVAILABLE");
    if(!state?.initialized||!state.enrollmentsInitialized||state.attendanceInitialized!==true||state.attendanceReadable!==true)
      throw new Error("SYNC_ATTENDANCE_SNAPSHOT_REQUIRED");
    const classes=(await this.store.catalog()).classes;
    const schoolClass=classes.find(row=>row.id===input.schoolClassId);
    if(!schoolClass)throw new Error("CLASS_NOT_AVAILABLE_OFFLINE");
    const year=(await this.store.academicYears()).find(row=>row.id===schoolClass.academicYearId);
    if(!year||input.attendanceDate<year.startsOn.slice(0,10)||input.attendanceDate>year.endsOn.slice(0,10))
      throw new Error("ATTENDANCE_DATE_OUTSIDE_ACADEMIC_YEAR");
    const expected=(await this.store.enrollments()).filter(row=>row.schoolClassId===input.schoolClassId&&row.academicYearId===schoolClass.academicYearId&&row.status==="ACTIVE"&&row.syncState!=="CONFLICT").map(row=>row.id).sort();
    const records=input.records.map(row=>({enrollmentId:row.enrollmentId,status:row.status,reason:row.reason?.trim()||null})).sort((a,b)=>a.enrollmentId.localeCompare(b.enrollmentId));
    if(!records.length||records.length>500||records.some(row=>!["PRESENT","ABSENT","LATE","EXCUSED"].includes(row.status)||(row.reason!==null&&row.reason.length>500))||
      new Set(records.map(row=>row.enrollmentId)).size!==records.length||expected.length!==records.length||expected.some((id,index)=>id!==records[index].enrollmentId))
      throw new Error("ATTENDANCE_ROSTER_MISMATCH");
    const current=(await this.store.attendanceSheets()).find(row=>row.schoolClassId===input.schoolClassId&&row.attendanceDate===input.attendanceDate);
    if(input.operationKind==="CREATE"&&current)throw new Error("ATTENDANCE_SHEET_ALREADY_EXISTS_LOCALLY");
    if(input.operationKind==="UPDATE"&&(!current||current.id!==input.id||current.syncState==="CONFLICT"))throw new Error("ATTENDANCE_SHEET_CONFLICT_REQUIRES_RESOLUTION");
    const now=new Date().toISOString();
    const sheet:LocalAttendanceSheet={id:input.operationKind==="CREATE"?this.makeId():current!.id,schoolClassId:input.schoolClassId,
      attendanceDate:input.attendanceDate,syncVersion:input.operationKind==="CREATE"?1:current!.syncVersion+1,
      records,createdAt:input.operationKind==="CREATE"?now:current!.createdAt,updatedAt:now,syncState:"PENDING"};
    const payload={classId:sheet.schoolClassId,attendanceDate:sheet.attendanceDate,records};
    if(new TextEncoder().encode(JSON.stringify(payload)).byteLength>64*1024)throw new Error("ATTENDANCE_SHEET_PAYLOAD_TOO_LARGE");
    await this.outbox.enqueue({idempotencyKey:this.makeId(),aggregateType:"attendance_sheet",aggregateId:sheet.id,
      operationKind:input.operationKind,sequence:sheet.syncVersion,baseVersion:sheet.syncVersion-1,payload});
    await this.store.upsertAttendanceSheet(sheet);
    return sheet;
  }
  async enqueueAttendanceSheetDelete(sheetId:string):Promise<void> {
    const state=await this.store.state();
    if(!state?.initialized||state.attendanceInitialized!==true||state.attendanceReadable!==true||
      !this.store.attendanceSheets||!this.store.removeAttendanceSheet)throw new Error("SYNC_ATTENDANCE_SNAPSHOT_REQUIRED");
    const current=(await this.store.attendanceSheets()).find(row=>row.id===sheetId);
    if(!current)throw new Error("ATTENDANCE_SHEET_NOT_FOUND_LOCALLY");
    if(current.syncState==="CONFLICT")throw new Error("ATTENDANCE_SHEET_CONFLICT_REQUIRES_RESOLUTION");
    await this.outbox.enqueue({idempotencyKey:this.makeId(),aggregateType:"attendance_sheet",aggregateId:current.id,
      operationKind:"DELETE",sequence:current.syncVersion+1,baseVersion:current.syncVersion,payload:{}});
    await this.store.upsertAttendanceSheet?.({...current,syncState:"PENDING_DELETE"});
  }
  async canRetryAttendanceConflict(sheetId:string):Promise<boolean> {
    const [blocked,sheets]=await Promise.all([this.outbox.blockedEntries(),this.store.attendanceSheets?.()??Promise.resolve([])]);
    return blocked.some(entry=>entry.aggregateType==="attendance_sheet"&&entry.aggregateId===sheetId&&(entry.operationKind==="UPDATE"||entry.operationKind==="DELETE"))&&
      sheets.some(sheet=>sheet.id===sheetId&&sheet.syncState==="CONFLICT");
  }

  async resolveAttendanceConflict(sheetId:string,choice:"SERVER"|"LOCAL"="SERVER"):Promise<LocalAttendanceSheet[]> {
    const state=await this.store.state();
    if(!state?.initialized||!state.deviceId||!this.store.applyAttendanceSnapshot||!this.store.attendanceSheets)throw new Error("SYNC_INITIAL_SNAPSHOT_REQUIRED");
    const blocked=(await this.outbox.blockedEntries()).filter(entry=>entry.aggregateType==="attendance_sheet"&&entry.aggregateId===sheetId);
    if(blocked.length!==1)throw new Error("ATTENDANCE_CONFLICT_NOT_FOUND");
    const operation=blocked[0];
    const local=(await this.store.attendanceSheets()).find(sheet=>sheet.id===sheetId);
    if(!local||local.syncState!=="CONFLICT")throw new Error("ATTENDANCE_CONFLICT_CACHE_MISSING");
    if(choice==="LOCAL"&&operation.operationKind!=="UPDATE"&&operation.operationKind!=="DELETE")throw new Error("ATTENDANCE_LOCAL_RETRY_UNSUPPORTED");
    const rosterSnapshot=await this.json<{enrollments:LocalEnrollment[];enrollmentsComplete:boolean}>("/api/school/sync/snapshot",{deviceId:state.deviceId,enrollmentsOnly:true});
    if(!Array.isArray(rosterSnapshot.enrollments)||rosterSnapshot.enrollmentsComplete!==true)throw new Error("ENROLLMENT_READ_PERMISSION_REQUIRED");
    await this.store.applyEnrollmentSnapshot(rosterSnapshot.enrollments,true);
    const snapshot=await this.json<{attendanceSheets:LocalAttendanceSheet[];attendanceReadable:boolean}>("/api/school/sync/snapshot",{deviceId:state.deviceId,attendanceOnly:true});
    if(!Array.isArray(snapshot.attendanceSheets)||snapshot.attendanceReadable!==true)throw new Error("ATTENDANCE_READ_PERMISSION_REQUIRED");
    const server=snapshot.attendanceSheets.find(sheet=>sheet.id===sheetId);
    if(choice==="LOCAL"&&(!server||server.schoolClassId!==local.schoolClassId||server.attendanceDate!==local.attendanceDate))
      throw new Error("ATTENDANCE_SERVER_SHEET_MISSING");
    try {
      await this.store.applyAttendanceSnapshot(snapshot.attendanceSheets,true,true,[sheetId]);
      await this.outbox.discardBlockedAggregate("attendance_sheet",sheetId);
      if(choice==="LOCAL") {
        if(operation.operationKind==="DELETE")await this.enqueueAttendanceSheetDelete(sheetId);
        else await this.enqueueAttendanceSheet({id:sheetId,schoolClassId:local.schoolClassId,attendanceDate:local.attendanceDate,
          records:local.records,operationKind:"UPDATE"});
      }
    } catch(error) {
      if(choice==="LOCAL")await this.store.upsertAttendanceSheet?.({...local,syncState:"CONFLICT"});
      throw error;
    }
    return this.store.attendanceSheets();
  }
  async enqueueStudentMutation(student: LocalStudent, operationKind: "CREATE" | "UPDATE"): Promise<void> {
    if (!isStudent(student)) throw new Error("Dossier élève local invalide.");
    const state = await this.store.state();
    if (!state?.initialized) throw new Error("SYNC_INITIAL_SNAPSHOT_REQUIRED");
    if (!/^KLS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(student.studentCode)) {
      throw new Error("Code d’identification élève invalide.");
    }
    const collision = (await this.store.students()).find(current =>
      current.id !== student.id && current.studentCode === student.studentCode
    );
    if (collision) throw new Error("Collision de code d’identification. Réessayez avec un nouvel identifiant.");
    const baseVersion = operationKind === "CREATE" ? 0 : student.syncVersion - 1;
    const sequence = student.syncVersion;
    if ((operationKind === "CREATE" && sequence !== 1) ||
        (operationKind === "UPDATE" && baseVersion < 1)) {
      throw new Error("SYNC_STUDENT_VERSION_INVALID");
    }
    await this.outbox.enqueue({
      idempotencyKey: this.makeId(),
      aggregateType: "student",
      aggregateId: student.id,
      operationKind,
      sequence,
      baseVersion,
      payload: {
        studentCode: student.studentCode,
        firstName: student.firstName,
        lastName: student.lastName,
        dateOfBirth: student.dateOfBirth,
        campusId: student.campusId,
      },
    });
    await this.store.upsertStudent(student);
  }
  async enqueueStudentDeletion(student: LocalStudent): Promise<void> {
    if (!isStudent(student)) throw new Error("Dossier élève local invalide.");
    const state = await this.store.state();
    if (!state?.initialized) throw new Error("SYNC_INITIAL_SNAPSHOT_REQUIRED");
    await this.outbox.enqueue({
      idempotencyKey: this.makeId(),
      aggregateType: "student",
      aggregateId: student.id,
      operationKind: "DELETE",
      sequence: student.syncVersion + 1,
      baseVersion: student.syncVersion,
      payload: {},
    });
    await this.store.removeStudent(student.id);
  }
  async resolveEnrollmentConflict(enrollmentId:string):Promise<LocalEnrollment[]> {
    const state=await this.store.state();
    if(!state?.initialized||!state.deviceId)throw new Error("SYNC_INITIAL_SNAPSHOT_REQUIRED");
    const snapshot=await this.json<{enrollments:LocalEnrollment[];enrollmentsComplete:boolean}>("/api/school/sync/snapshot",{
      deviceId:state.deviceId,enrollmentsOnly:true,
    });
    if(!Array.isArray(snapshot.enrollments)||snapshot.enrollmentsComplete!==true) {
      throw new Error("ENROLLMENT_READ_PERMISSION_REQUIRED");
    }
    await this.outbox.discardBlockedAggregate("student_enrollment",enrollmentId);
    await this.store.applyEnrollmentSnapshot(snapshot.enrollments,true,[enrollmentId]);
    return this.store.enrollments();
  }
  async enqueueEnrollmentCreate(studentId:string,schoolClassId:string):Promise<LocalEnrollment> {
    const state=await this.store.state();
    if(!state?.initialized||!state.enrollmentsInitialized)throw new Error("SYNC_ENROLLMENT_SNAPSHOT_REQUIRED");
    const student=(await this.store.students()).find(row=>row.id===studentId&&row.status==="ACTIVE");
    if(!student)throw new Error("STUDENT_NOT_AVAILABLE_OFFLINE");
    const schoolClass=(await this.store.catalog()).classes.find(row=>row.id===schoolClassId);
    if(!schoolClass)throw new Error("CLASS_NOT_AVAILABLE_OFFLINE");
    const year=(await this.store.academicYears()).find(row=>row.id===schoolClass.academicYearId&&row.status==="ACTIVE");
    if(!year)throw new Error("ACTIVE_ACADEMIC_YEAR_NOT_AVAILABLE_OFFLINE");
    const duplicate=(await this.store.enrollments()).find(row=>row.studentId===studentId&&row.academicYearId===year.id&&
      (row.status==="ACTIVE"||row.syncState==="PENDING"||row.syncState==="CONFLICT"));
    if(duplicate)throw new Error("ACTIVE_ENROLLMENT_ALREADY_EXISTS_LOCALLY");
    const now=new Date().toISOString();
    const enrollment:LocalEnrollment={
      id:this.makeId(),studentId,academicYearId:year.id,schoolClassId,status:"ACTIVE",syncVersion:1,
      enrolledAt:now,withdrawnAt:null,createdAt:now,updatedAt:now,syncState:"PENDING",
    };
    await this.outbox.enqueue({
      idempotencyKey:this.makeId(),aggregateType:"student_enrollment",aggregateId:enrollment.id,
      operationKind:"CREATE",sequence:1,baseVersion:0,payload:{studentId,schoolClassId},
    });
    await this.store.upsertEnrollment(enrollment);
    return enrollment;
  }
  async enqueueEnrollmentWithdrawal(enrollmentId:string):Promise<LocalEnrollment> {
    const state=await this.store.state();
    if(!state?.initialized||!state.enrollmentsInitialized)throw new Error("SYNC_ENROLLMENT_SNAPSHOT_REQUIRED");
    const enrollment=(await this.store.enrollments()).find(row=>row.id===enrollmentId);
    if(!enrollment||enrollment.status!=="ACTIVE")throw new Error("ACTIVE_ENROLLMENT_NOT_AVAILABLE_OFFLINE");
    if(enrollment.syncState==="CONFLICT")throw new Error("ENROLLMENT_CONFLICT_REQUIRES_RESOLUTION");
    const now=new Date().toISOString();
    const withdrawn:LocalEnrollment={...enrollment,status:"WITHDRAWN",syncVersion:enrollment.syncVersion+1,
      withdrawnAt:now,updatedAt:now,syncState:"PENDING"};
    await this.outbox.enqueue({
      idempotencyKey:this.makeId(),aggregateType:"student_enrollment",aggregateId:enrollment.id,
      operationKind:"UPDATE",sequence:withdrawn.syncVersion,baseVersion:enrollment.syncVersion,
      payload:{status:"WITHDRAWN"},
    });
    await this.store.upsertEnrollment(withdrawn);
    return withdrawn;
  }
  async syncOnce(): Promise<SyncSummary> {
    let state = await this.store.state();
    const wasRegistered = !!state?.deviceId;
    if (!state) {
      state = { deviceKey: this.makeId(), deviceId: null, cursor: null, initialized: false };
      await this.store.saveState(state);
    }
    if (!state.deviceId) {
      const registered = await this.json<{ device: { id: string } }>("/api/school/sync/devices", { deviceKey: state.deviceKey, platform: "WEB" });
      if (!registered.device?.id) throw new Error("Réponse d'enregistrement d'appareil invalide.");
      state = { ...state, deviceId: registered.device.id }; await this.store.saveState(state);
    }
    let snapshotApplied = false;
    if (!state.initialized) {
      const snapshot = await this.json<{ students: LocalStudent[]; campuses: LocalCampus[]; academicYears: LocalAcademicYear[]; classes:LocalSchoolClass[]; subjects:LocalSubject[]; classSubjects:LocalClassSubject[]; enrollments:LocalEnrollment[]; enrollmentsComplete:boolean; attendanceSheets?:LocalAttendanceSheet[]; attendanceReadable?:boolean; cursor: string; complete: boolean; catalogComplete: boolean }>("/api/school/sync/snapshot", { deviceId: state.deviceId, attendanceSheets:true });
      if (!snapshot.complete || !Array.isArray(snapshot.students) || !Array.isArray(snapshot.campuses) || !Array.isArray(snapshot.academicYears) || !Array.isArray(snapshot.classes) || !Array.isArray(snapshot.subjects) || !Array.isArray(snapshot.classSubjects) || !Array.isArray(snapshot.enrollments) || typeof snapshot.enrollmentsComplete !== "boolean" || (snapshot.attendanceSheets !== undefined && !Array.isArray(snapshot.attendanceSheets)) || typeof snapshot.cursor !== "string") throw new Error("Snapshot initial incomplet.");
      await this.store.applySnapshot(snapshot.students, snapshot.cursor, snapshot.campuses, snapshot.academicYears, snapshot.classes, snapshot.subjects, snapshot.classSubjects, snapshot.catalogComplete === true, snapshot.enrollments, snapshot.attendanceSheets ?? [], snapshot.attendanceReadable === true);
      state = { ...(await this.store.state() ?? state), cursor: snapshot.cursor, initialized: true, academicYearsInitialized: true, catalogInitialized: snapshot.catalogComplete === true, enrollmentsInitialized: snapshot.enrollmentsComplete, attendanceInitialized:true, attendanceReadable:snapshot.attendanceReadable === true }; await this.store.saveState(state);
      snapshotApplied = true;
    } else if (!state.academicYearsInitialized) {
      const snapshot = await this.json<{ academicYears: LocalAcademicYear[] }>("/api/school/sync/snapshot", {
        deviceId: state.deviceId, academicYearsOnly: true,
      });
      if (!Array.isArray(snapshot.academicYears)) throw new Error("Snapshot des années académiques incomplet.");
      await this.store.applyAcademicYearSnapshot(snapshot.academicYears);
      state = (await this.store.state()) ?? { ...state, academicYearsInitialized: true };
    } else if (!state.catalogInitialized) {
      const snapshot = await this.json<{ classes:LocalSchoolClass[]; subjects:LocalSubject[]; classSubjects:LocalClassSubject[]; catalogComplete: boolean }>("/api/school/sync/snapshot", {
        deviceId: state.deviceId, catalogOnly: true,
      });
      if (!Array.isArray(snapshot.classes) || !Array.isArray(snapshot.subjects) || !Array.isArray(snapshot.classSubjects)) throw new Error("Snapshot du catalogue scolaire incomplet.");
      await this.store.applyCatalogSnapshot(snapshot.classes, snapshot.subjects, snapshot.classSubjects, snapshot.catalogComplete === true);
      state = (await this.store.state()) ?? { ...state, catalogInitialized: snapshot.catalogComplete === true };
    } else if (!state.enrollmentsInitialized) {
      const snapshot = await this.json<{ enrollments:LocalEnrollment[]; enrollmentsComplete:boolean }>("/api/school/sync/snapshot", {
        deviceId: state.deviceId, enrollmentsOnly: true,
      });
      if (!Array.isArray(snapshot.enrollments) || typeof snapshot.enrollmentsComplete !== "boolean") throw new Error("Snapshot des inscriptions incomplet.");
      await this.store.applyEnrollmentSnapshot(snapshot.enrollments, snapshot.enrollmentsComplete);
      state = (await this.store.state()) ?? { ...state, enrollmentsInitialized: snapshot.enrollmentsComplete };
    }
    if(state.initialized&&state.enrollmentsInitialized&&state.attendanceInitialized!==true&&this.store.applyAttendanceSnapshot) {
      try {
        const snapshot=await this.json<{attendanceSheets:LocalAttendanceSheet[];attendanceReadable:boolean}>("/api/school/sync/snapshot",{deviceId:state.deviceId,attendanceOnly:true});
        if(!Array.isArray(snapshot.attendanceSheets)||typeof snapshot.attendanceReadable!=="boolean")throw new Error("Snapshot des présences incomplet.");
        await this.store.applyAttendanceSnapshot(snapshot.attendanceSheets,true,snapshot.attendanceReadable);
        state={...(await this.store.state()??state),attendanceInitialized:true,attendanceReadable:snapshot.attendanceReadable};
      } catch(error) {
        if(error instanceof SyncHttpError&&error.status===403) {
          await this.store.applyAttendanceSnapshot([],true,false);
          state={...(await this.store.state()??state),attendanceInitialized:true,attendanceReadable:false};
        } else throw error;
      }
      await this.store.saveState(state);
    }
    if(state.initialized&&state.assessmentInitialized!==true&&this.store.applyAssessmentSnapshot) {
      try {
        const snapshot=await this.json<{assessments:LocalAssessment[];assessmentsReadable:boolean}>("/api/school/sync/snapshot",{deviceId:state.deviceId,assessmentsOnly:true});
        if(!Array.isArray(snapshot.assessments)||snapshot.assessmentsReadable!==true)throw new Error("Snapshot des évaluations incomplet.");
        await this.store.applyAssessmentSnapshot(snapshot.assessments,true,true);
        state={...(await this.store.state()??state),assessmentInitialized:true,assessmentReadable:true};
      } catch(error) {
        if(error instanceof SyncHttpError&&error.status===403) {
          await this.store.applyAssessmentSnapshot([],true,false);
          state={...(await this.store.state()??state),assessmentInitialized:true,assessmentReadable:false};
        } else throw error;
      }
      await this.store.saveState(state);
    }
    if(state.initialized&&state.reportCardsInitialized!==true&&this.store.applyReportCardSnapshot) {
      try {
        await this.downloadReportCardSnapshot(state.deviceId!);
        state=await this.store.state()??{...state,reportCardsInitialized:true,reportCardsReadable:true};
      } catch(error) {
        if(error instanceof SyncHttpError&&error.status===403) {
          await this.store.applyReportCardSnapshot([],true,false);
          state={...(await this.store.state()??state),reportCardsInitialized:true,reportCardsReadable:false};
        } else throw error;
      }
      await this.store.saveState(state);
    }
    const acceptedForPull: Array<{ aggregateId: string; version: number }> = [];
    let timetableResultNeedsSnapshot = false;
    const push = await this.outbox.flush(async (entry: SyncQueueEntry) => {
      try {
        const result = await this.json<{ accepted: number; operations: Array<{ idempotencyKey: string; status: string }> }>("/api/school/sync/push", {
          deviceId: state!.deviceId, operations: [{ idempotencyKey: entry.idempotencyKey, aggregateType: entry.aggregateType,
            aggregateId: entry.aggregateId, operationKind: entry.operationKind, sequence: entry.sequence,
            baseVersion: entry.baseVersion, payload: (() => {
              const payload = entry.payload as Record<string, unknown>;
              if (entry.aggregateType === "student" && typeof payload.admissionNumber === "string" && typeof payload.studentCode !== "string") {
                const { admissionNumber: _legacyAdmissionNumber, ...rest } = payload;
                return { ...rest, studentCode: studentIdentificationCode(entry.aggregateId) };
              }
              return payload;
            })() }],
        });
        const operation = Array.isArray(result.operations)
          ? result.operations.find((item) => item.idempotencyKey === entry.idempotencyKey)
          : undefined;
        if (result.accepted !== 1 || !operation) return { status: "retry" as const, code: "PUSH_NOT_ACCEPTED" };
        if (operation.status === "PENDING") return { status: "retry" as const, code: "SERVER_OPERATION_PENDING" };
        if (operation.status === "FAILED") return { status: "conflict" as const, code: "SERVER_OPERATION_FAILED" };
        if (operation.status !== "COMPLETED") return { status: "retry" as const, code: "PUSH_STATUS_UNKNOWN" };
        acceptedForPull.push({ aggregateId: entry.aggregateId, version: entry.sequence });
        if (entry.aggregateType === "timetable_slot" && entry.operationKind === "DELETE") timetableResultNeedsSnapshot = true;
        return { status: "accepted" as const, serverVersion: entry.sequence };
      } catch (error) {
        if (error instanceof SyncHttpError && error.status >= 400 && error.status < 500 && error.status !== 429 && error.status !== 401)
          return { status: "conflict" as const, code: error.code };
        return { status: "retry" as const, code: error instanceof SyncHttpError ? error.code : "PUSH_FAILED" };
      }
    });
    for (const entry of await this.outbox.blockedEntries()) {
      if (entry.aggregateType === "timetable_slot") {
        await this.timetableCache?.setSyncState(entry.aggregateId, "CONFLICT");
        timetableResultNeedsSnapshot = true;
      } else if (entry.aggregateType === "student_enrollment") {
        await this.store.setEnrollmentSyncState(entry.aggregateId,"CONFLICT");
      } else if(entry.aggregateType==="attendance_sheet") {
        await this.store.setAttendanceSyncState?.(entry.aggregateId,"CONFLICT");
      }
      else if(entry.aggregateType==="assessment") {
        await this.store.setAssessmentSyncState?.(entry.aggregateId,"CONFLICT");
      }
    }
    if (timetableResultNeedsSnapshot && this.timetableCache) {
      // Refresh after both accepted and rejected mutations. A server row restores
      // a conflicted deletion; an absent row confirms an accepted deletion.
      await this.syncTimetableSnapshot();
    }
    const awaiting = new Map((state.awaiting ?? []).map(item => [item.aggregateId + ":" + item.version, item]));
    for (const item of acceptedForPull) awaiting.set(item.aggregateId + ":" + item.version, item);
    state = { ...state, awaiting: [...awaiting.values()] };
    await this.store.saveState(state);
    let pulled = 0, pages = 0, hasMore = false;
    let cursor = state.cursor;
    do {
      const page: { changes: SyncChange[]; nextCursor: string; hasMore: boolean; enrollmentsReadable?: boolean; attendanceReadable?:boolean; assessmentsReadable?:boolean; reportCardsReadable?:boolean; timetableReadable?:boolean } = await this.json<{ changes: SyncChange[]; nextCursor: string; hasMore: boolean; enrollmentsReadable?: boolean; attendanceReadable?:boolean; assessmentsReadable?:boolean; reportCardsReadable?:boolean; timetableReadable?:boolean }>("/api/school/sync/pull", {
        deviceId: state.deviceId, cursor, limit: 100, attendanceSheets:true, assessmentGrades:state.assessmentReadable===true, reportCards:true, guardians:true,
      });
      if (!Array.isArray(page.changes) || typeof page.nextCursor !== "string" || typeof page.hasMore !== "boolean")
        throw new Error("Réponse Pull invalide.");
      for (const change of page.changes) {
        for (const [key, item] of awaiting) {
          if (item.aggregateId === change.entityId && change.changeVersion >= item.version) awaiting.delete(key);
        }
      }
      // A locked or uninitialized Guardian cache cannot safely consume tombstones.
      // Persist a non-PII resnapshot marker before advancing the shared Pull cursor.
      const guardianChanges = page.changes.filter(change =>
        change.entityType === "guardian" || change.entityType === "student_guardian");
      if (guardianChanges.length && this.guardianCache) {
        if (this.guardianCache.isUnlocked && this.guardianCache.boundDeviceId === state.deviceId) {
          if (await this.guardianCache.hasSnapshot()) {
            await this.applyGuardianTombstones(guardianChanges);
          } else {
            await this.guardianCache.markNeedsSnapshot(state.deviceId!);
            await this.syncGuardianSnapshot();
          }
        } else {
          await this.guardianCache.markNeedsSnapshot(state.deviceId!);
        }
      }
      await this.store.applyChanges(page.changes, page.nextCursor);
      if (page.timetableReadable === true && page.changes.some(change => change.entityType === "timetable_slot")) {
        await this.syncTimetableSnapshot();
      }
      if(page.reportCardsReadable===true&&state.reportCardsReadable!==true&&this.store.applyReportCardSnapshot) {
        await this.downloadReportCardSnapshot(state.deviceId!);
        state={...(await this.store.state()??state),reportCardsInitialized:true,reportCardsReadable:true};
      }
      if (page.enrollmentsReadable === false) {
        await this.store.applyEnrollmentSnapshot([], false);
      }
      if(page.attendanceReadable===false)await this.store.applyAttendanceSnapshot?.([],true,false);
      if(page.assessmentsReadable===false&&state.assessmentReadable===true)await this.store.applyAssessmentSnapshot?.([],true,false);
      if(page.reportCardsReadable===false&&state.reportCardsReadable===true)await this.store.applyReportCardSnapshot?.([],true,false);
      cursor = page.nextCursor;
      state = { ...state, cursor, ...(page.enrollmentsReadable === false ? { enrollmentsInitialized: false } : {}),
        ...(page.attendanceReadable===false?{attendanceInitialized:true,attendanceReadable:false}:{}),
        ...(page.attendanceReadable===true&&state.attendanceReadable===false?{attendanceInitialized:false,attendanceReadable:true}:{}),
        ...(page.assessmentsReadable===false?{assessmentInitialized:true,assessmentReadable:false}:{}),
        ...(page.reportCardsReadable===false?{reportCardsInitialized:true,reportCardsReadable:false}:{}),
        awaiting: [...awaiting.values()] };
      await this.store.saveState(state);
      pulled += page.changes.length; pages++; hasMore = page.hasMore;
      if (pages >= 50 && hasMore) break;
    } while (hasMore);
    state = { ...state, cursor, awaiting: [...awaiting.values()] }; await this.store.saveState(state);
    const localPending = await this.outbox.pendingCount();
    return { registered: wasRegistered || !!state.deviceId, snapshotApplied, pushed: push.accepted,
      blocked: push.blocked, retried: push.retried, pulled, pages, hasMore, serverPending: awaiting.size, localPending };
  }
}

export function startPwaSync(client: PwaSyncClient, target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
  onResult: (summary: SyncSummary) => void = () => undefined,
  onError: (error: unknown) => void = () => undefined,
  lockName?: string,
  lockManagerOverride?: Pick<LockManager, "request">,
  lockRetryBaseMs = 1_000,
  retryBaseMs = 2_000,
  retryMaxMs = 60_000): () => void {
  let running = false, stopped = false, pending = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let errorRetryTimer: ReturnType<typeof setTimeout> | undefined;
  let followUpTimer: ReturnType<typeof setTimeout> | undefined;
  let followUpDelay = 2_000;
  let lockRetries = 0;
  let errorRetries = 0;
  const scheduleErrorRetry = (error: unknown) => {
    if (stopped || errorRetryTimer) return;
    const retryable = error instanceof SyncHttpError
      ? error.status === 0 || error.status === 429 || error.status >= 500
      : false;
    if (!retryable) return;
    const exponentialDelay = Math.min(retryMaxMs, retryBaseMs * 2 ** Math.min(errorRetries, 10));
    const serverDelay = error instanceof SyncHttpError ? error.retryAfterMs ?? 0 : 0;
    const delay = Math.min(retryMaxMs, Math.max(exponentialDelay, serverDelay));
    errorRetries++;
    errorRetryTimer = setTimeout(() => {
      errorRetryTimer = undefined;
      void run();
    }, delay);
  };
  const scheduleFollowUp = () => {
    if (stopped || followUpTimer) return;
    followUpTimer = setTimeout(() => {
      followUpTimer = undefined;
      void run();
    }, followUpDelay);
    followUpDelay = Math.min(30_000, followUpDelay * 2);
  };
  const scheduleLockRetry = () => {
    if (stopped || retryTimer) return;
    const delay = Math.min(30_000, lockRetryBaseMs * 2 ** Math.min(lockRetries, 5));
    lockRetries++;
    retryTimer = setTimeout(() => { retryTimer = undefined; void run(); }, delay);
  };
  const run = async () => {
    if (stopped) return;
    if (running) { pending = true; return; }
    running = true;
    try {
      if (lockName) {
        const lockManager = lockManagerOverride ?? (typeof navigator === "undefined" ? undefined : navigator.locks);
        if (!lockManager) throw new Error("SYNC_LOCK_UNAVAILABLE");
        let acquired = false;
        await lockManager.request(lockName, { mode: "exclusive", ifAvailable: true }, async (lock) => {
          if (!lock || stopped) return;
          acquired = true;
          lockRetries = 0;
          const summary = await client.syncOnce();
          errorRetries = 0;
          onResult(summary);
          if (summary.serverPending > 0 || summary.hasMore || summary.retried > 0 || summary.localPending > 0) scheduleFollowUp();
          else followUpDelay = 2_000;
        });
        if (!acquired && !stopped) {
          onError(new Error("SYNC_LOCK_BUSY"));
          scheduleLockRetry();
        }
      } else {
        const summary = await client.syncOnce();
        errorRetries = 0;
        onResult(summary);
        if (summary.serverPending > 0 || summary.hasMore || summary.retried > 0 || summary.localPending > 0) scheduleFollowUp();
        else followUpDelay = 2_000;
      }
    } catch (error) {
      onError(error);
      scheduleErrorRetry(error);
    }
    finally { running = false; if (pending && !stopped) { pending = false; void run(); } }
  };
  const online = () => {
    if (errorRetryTimer) clearTimeout(errorRetryTimer);
    errorRetryTimer = undefined;
    errorRetries = 0;
    void run();
  };
  target.addEventListener("online", online);
  target.addEventListener("focus", online);
  target.addEventListener("klarysmart:sync", online as EventListener);
  void run();
  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (errorRetryTimer) clearTimeout(errorRetryTimer);
    if (followUpTimer) clearTimeout(followUpTimer);
    retryTimer = undefined;
    errorRetryTimer = undefined;
    followUpTimer = undefined;
    target.removeEventListener("online", online);
    target.removeEventListener("focus", online);
    target.removeEventListener("klarysmart:sync", online as EventListener);
  };
}

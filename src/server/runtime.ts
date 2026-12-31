import { PrismaClient } from "@prisma/client";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthService } from "../auth/service.js";
import { createAuthHttpHandler, readSessionCookie } from "../auth/http.js";
import { PrismaAuthRepository } from "../auth/prisma-repository.js";
import { PostgresLoginRateLimiter } from "../auth/postgres-rate-limiter.js";
import { createCampusRouteHandlers } from "../school/campuses.js";
import { createStudentRouteHandlers } from "../school/students.js";
import { createGuardianRegistryHandlers } from "../school/guardians.js";
import { createClassRouteHandlers } from "../school/classes.js";
import { createAccessControlHandlers } from "../school/access-control.js";
import { createInitialSchoolOnboardingHandler } from "../school/onboarding-http.js";
import { createAttendanceRouteHandlers } from "../school/attendance.js";
import { createGradeRouteHandlers } from "../school/grades.js";
import { createReportCardHandlers } from "../school/report-cards.js";
import { createTimetableHandlers } from "../school/timetable.js";
import { createFinanceHandlers } from "../school/finance.js";
import { createParentPortalHandlers } from "../school/parent-portal.js";
import { createStudentPortalHandlers } from "../school/student-portal.js";
import { createCommunicationsHandlers } from "../school/communications.js";
import { createPortalCommunicationsHandler } from "../school/portal-communications.js";
import { createNotificationPreferenceHandlers } from "../school/notification-preferences.js";
import { createPrivateMessageHandlers } from "../school/private-messages.js";
import { createStaffRouteHandlers } from "../school/staff.js";
import { createStaffContractHandlers } from "../school/staff-contracts.js";
import { createStaffAttendanceHandlers } from "../school/staff-attendance.js";
import { createStaffPayrollHandlers } from "../school/staff-payroll.js";
import { createReportStatisticsHandlers } from "../school/reports.js";
import { createSyncDeviceHandlers } from "../school/sync-devices.js";
import { createSyncPushHandler } from "../sync/push.js";
import { createSyncPullHandler, createSyncSnapshotHandler } from "../sync/pull.js";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required server environment variable: ${name}`);
  return value;
}

function createRuntime() {
  const runtimeDatabaseUrl = requiredEnv("DATABASE_URL");
  const authDatabaseUrl = requiredEnv("AUTH_DATABASE_URL");
  const allowedOrigins = requiredEnv("AUTH_ALLOWED_ORIGINS").split(",").map((origin) => origin.trim()).filter(Boolean);
  if (allowedOrigins.length === 0) throw new Error("AUTH_ALLOWED_ORIGINS must contain at least one exact origin.");

  const runtimePrisma = new PrismaClient({ datasources: { db: { url: runtimeDatabaseUrl } } });
  const authPrisma = new PrismaClient({ datasources: { db: { url: authDatabaseUrl } } });
  const authService = new AuthService(new PrismaAuthRepository(authPrisma), new PostgresLoginRateLimiter(authPrisma));
  const students = createStudentRouteHandlers(authService, runtimePrisma);
  const guardians = createGuardianRegistryHandlers(authService, runtimePrisma);
  const classes = createClassRouteHandlers(authService, runtimePrisma);
  const access = createAccessControlHandlers(authService, runtimePrisma);
  const attendance = createAttendanceRouteHandlers(authService, runtimePrisma);
  const grades = createGradeRouteHandlers(authService, runtimePrisma);
  const reportCards = createReportCardHandlers(authService, runtimePrisma);
  const timetable = createTimetableHandlers(authService, runtimePrisma);
  const finance = createFinanceHandlers(authService, runtimePrisma);
  const parentPortal = createParentPortalHandlers(authService, runtimePrisma);
  const studentPortal = createStudentPortalHandlers(authService, runtimePrisma);
  const communications = createCommunicationsHandlers(authService, runtimePrisma);
  const portalCommunications = createPortalCommunicationsHandler(authService, runtimePrisma);
  const notificationPreferences = createNotificationPreferenceHandlers(authService, runtimePrisma);
  const privateMessages = createPrivateMessageHandlers(authService, runtimePrisma);
  const staff = createStaffRouteHandlers(authService, runtimePrisma);
  const staffContracts = createStaffContractHandlers(authService, runtimePrisma);
  const staffAttendance = createStaffAttendanceHandlers(authService, runtimePrisma);
  const staffPayroll = createStaffPayrollHandlers(authService, runtimePrisma);
  const reports = createReportStatisticsHandlers(authService, runtimePrisma);
  const syncDevices = createSyncDeviceHandlers(authService, runtimePrisma);
  const syncPush = createSyncPushHandler(authService, runtimePrisma);
  const syncPull = createSyncPullHandler(authService, runtimePrisma, process.env.SYNC_CURSOR_SECRET);
  const syncSnapshot = createSyncSnapshotHandler(authService, runtimePrisma, process.env.SYNC_CURSOR_SECRET);
  return {
    authHttpHandler: createAuthHttpHandler(authService, { allowedOrigins }),
    campus: createCampusRouteHandlers(authService, runtimePrisma),
    students,
    guardians,
    classes,
    access,
    attendance,
    grades,
    reportCards,
    timetable,
    finance,
    parentPortal,
    studentPortal,
    communications,
    portalCommunications,
    notificationPreferences,
    privateMessages,
    staff,
    staffContracts,
    staffAttendance,
    staffPayroll,
    reports,
    syncDevices,
    syncPush,
    syncPull,
    syncSnapshot,
    authService,
  };
}

let runtime: ReturnType<typeof createRuntime> | undefined;
function getRuntime() {
  runtime ??= createRuntime();
  return runtime;
}

export function handleAuthHttp(request: Request): Promise<Response> {
  return getRuntime().authHttpHandler(request);
}
export function handleCampusList(request: Request): Promise<Response> {
  return getRuntime().campus.list(request);
}
export function handleCampusCreate(request: Request): Promise<Response> {
  return getRuntime().campus.create(request);
}
export function handleCampusRename(request: Request): Promise<Response> {
  return getRuntime().campus.rename(request);
}
export function handleCampusDelete(request: Request): Promise<Response> {
  return getRuntime().campus.delete(request);
}

export function handleStudentsList(request: Request): Promise<Response> { return getRuntime().students.list(request); }
export function handleStudentCreate(request: Request): Promise<Response> { return getRuntime().students.create(request); }
export function handleStudentUpdate(request: Request): Promise<Response> { return getRuntime().students.update(request); }
export function handleStudentDelete(request: Request): Promise<Response> { return getRuntime().students.delete(request); }
export function handleStudentGuardiansList(request: Request): Promise<Response> { return getRuntime().students.listGuardians(request); }
export function handleStudentGuardianCreate(request: Request): Promise<Response> { return getRuntime().students.createGuardian(request); }
export function handleStudentGuardianUpdate(request: Request): Promise<Response> { return getRuntime().students.updateGuardian(request); }
export function handleStudentGuardianRemove(request: Request): Promise<Response> { return getRuntime().students.removeGuardian(request); }
export function handleGuardianRegistryList(request: Request): Promise<Response> { return getRuntime().guardians.list(request); }
export function handleGuardianRegistryCreate(request: Request): Promise<Response> { return getRuntime().guardians.create(request); }
export function handleGuardianRegistryUpdate(request: Request): Promise<Response> { return getRuntime().guardians.update(request); }
export function handleGuardianRegistryAttach(request: Request): Promise<Response> { return getRuntime().guardians.attach(request); }
export function handleGuardianRegistryDetach(request: Request): Promise<Response> { return getRuntime().guardians.detach(request); }

export async function requireServerSession(): Promise<void> {
  const requestHeaders = await headers();
  const token = readSessionCookie(requestHeaders.get("cookie"));
  if (!token) redirect("/connexion");
  try {
    const principal = await getRuntime().authService.authenticate(token);
    if (!principal) redirect("/connexion");
  } catch {
    redirect("/connexion");
  }
}

export function handleAcademicYearsList(request:Request):Promise<Response>{return getRuntime().classes.yearsList(request);}
export function handleAcademicYearCreate(request:Request):Promise<Response>{return getRuntime().classes.yearCreate(request);}
export function handleAcademicYearClose(request:Request):Promise<Response>{return getRuntime().classes.yearClose(request);}
export function handleClassesList(request:Request):Promise<Response>{return getRuntime().classes.classesList(request);}
export function handleClassCreate(request:Request):Promise<Response>{return getRuntime().classes.classCreate(request);}
export function handleClassUpdate(request:Request):Promise<Response>{return getRuntime().classes.classUpdate(request);}
export function handleClassDelete(request:Request):Promise<Response>{return getRuntime().classes.classDelete(request);}
export function handleEnrollmentsList(request:Request):Promise<Response>{return getRuntime().classes.enrollmentsList(request);}
export function handleEnrollmentCreate(request:Request):Promise<Response>{return getRuntime().classes.enrollmentCreate(request);}
export function handleEnrollmentWithdraw(request:Request):Promise<Response>{return getRuntime().classes.enrollmentWithdraw(request);}

export function handleAccessList(request: Request): Promise<Response> { return getRuntime().access.list(request); }
export function handleAccessRoleCreate(request: Request): Promise<Response> { return getRuntime().access.createRole(request); }
export function handleAccessRoleUpdate(request: Request): Promise<Response> { return getRuntime().access.updateRole(request); }
export function handleAccessRoleAssign(request: Request): Promise<Response> { return getRuntime().access.assignRole(request); }
export function handleAccessMemberUpdate(request: Request): Promise<Response> { return getRuntime().access.updateMember(request); }
export function handleAccessMemberSuspend(request: Request): Promise<Response> { return getRuntime().access.suspendMember(request); }
export function handleAccessBootstrap(request: Request): Promise<Response> { return getRuntime().access.bootstrap(request); }

export function handleAccessRoleUnassign(request: Request): Promise<Response> { return getRuntime().access.unassignRole(request); }

export function handleAttendanceList(request: Request): Promise<Response> { return getRuntime().attendance.list(request); }
export function handleAttendanceCreate(request: Request): Promise<Response> { return getRuntime().attendance.create(request); }
export function handleAttendanceUpdate(request: Request): Promise<Response> { return getRuntime().attendance.update(request); }

export function handleSubjectsList(request: Request): Promise<Response> { return getRuntime().grades.subjectsList(request); }
export function handleSubjectCreate(request: Request): Promise<Response> { return getRuntime().grades.subjectCreate(request); }
export function handleSubjectDelete(request: Request): Promise<Response> { return getRuntime().grades.subjectDelete(request); }
export function handleClassSubjectDelete(request: Request): Promise<Response> { return getRuntime().grades.classSubjectDelete(request); }
export function handleAssessmentsList(request: Request): Promise<Response> { return getRuntime().grades.assessmentsList(request); }
export function handleAssessmentCreate(request: Request): Promise<Response> { return getRuntime().grades.assessmentCreate(request); }
export function handleAssessmentGradesList(request: Request): Promise<Response> { return getRuntime().grades.gradesList(request); }
export function handleAssessmentGradesSave(request: Request): Promise<Response> { return getRuntime().grades.gradesSave(request); }
export function handleAssessmentPublish(request: Request): Promise<Response> { return getRuntime().grades.publish(request); }

export function handleClassSubjectsList(request: Request): Promise<Response> { return getRuntime().grades.classSubjectsList(request); }
export function handleClassSubjectAssign(request: Request): Promise<Response> { return getRuntime().grades.classSubjectAssign(request); }

export function handleGradeAveragesList(request: Request): Promise<Response> { return getRuntime().grades.averagesList(request); }

export function handleReportCardsPreview(request: Request): Promise<Response> { return getRuntime().reportCards.preview(request); }
export function handleReportCardsIssue(request: Request): Promise<Response> { return getRuntime().reportCards.issue(request); }
export function handleReportCardsHistory(request: Request): Promise<Response> { return getRuntime().reportCards.history(request); }

export function handleTimetableList(request: Request): Promise<Response> { return getRuntime().timetable.list(request); }
export function handleTimetableCreate(request: Request): Promise<Response> { return getRuntime().timetable.create(request); }
export function handleTimetableUpdate(request: Request): Promise<Response> { return getRuntime().timetable.update(request); }
export function handleTimetableDelete(request: Request): Promise<Response> { return getRuntime().timetable.remove(request); }
export function handleTeachersList(request: Request): Promise<Response> { return getRuntime().timetable.teachersList(request); }
export function handleTeacherCreate(request: Request): Promise<Response> { return getRuntime().timetable.teacherCreate(request); }
export function handleRoomsList(request: Request): Promise<Response> { return getRuntime().timetable.roomsList(request); }
export function handleRoomCreate(request: Request): Promise<Response> { return getRuntime().timetable.roomCreate(request); }

export function handleFinanceDashboard(request: Request): Promise<Response> { return getRuntime().finance.dashboard(request); }
export function handleFinanceReport(request: Request): Promise<Response> { return getRuntime().finance.report(request); }
export function handleFinanceAccountCreate(request: Request): Promise<Response> { return getRuntime().finance.accountCreate(request); }
export function handleFinanceFeeCreate(request: Request): Promise<Response> { return getRuntime().finance.feeCreate(request); }
export function handleFinanceInvoiceCreate(request: Request): Promise<Response> { return getRuntime().finance.invoiceCreate(request); }
export function handleFinancePaymentCreate(request: Request): Promise<Response> { return getRuntime().finance.paymentCreate(request); }
export function handleFinanceExpenseCreate(request: Request): Promise<Response> { return getRuntime().finance.expenseCreate(request); }

export function handleParentPortalSummary(request: Request): Promise<Response> { return getRuntime().parentPortal.summary(request); }
export function handleParentPortalUsers(request: Request): Promise<Response> { return getRuntime().parentPortal.portalUsers(request); }
export function handleParentPortalLink(request: Request): Promise<Response> { return getRuntime().parentPortal.link(request); }
export function handleParentPortalUnlink(request: Request): Promise<Response> { return getRuntime().parentPortal.unlink(request); }

export function handleStudentPortalSummary(request: Request): Promise<Response> { return getRuntime().studentPortal.summary(request); }
export function handleStudentPortalLink(request: Request): Promise<Response> { return getRuntime().studentPortal.link(request); }
export function handleStudentPortalUnlink(request: Request): Promise<Response> { return getRuntime().studentPortal.unlink(request); }

export function handleAnnouncementsList(request: Request): Promise<Response> { return getRuntime().communications.list(request); }
export function handleAnnouncementCreate(request: Request): Promise<Response> { return getRuntime().communications.create(request); }
export function handleAnnouncementDraftUpdate(request: Request): Promise<Response> { return getRuntime().communications.updateDraft(request); }
export function handleAnnouncementPublish(request: Request): Promise<Response> { return getRuntime().communications.publish(request); }
export function handleAnnouncementArchive(request: Request): Promise<Response> { return getRuntime().communications.archive(request); }
export function handleNotificationsInbox(request: Request): Promise<Response> { return getRuntime().communications.inbox(request); }
export function handleNotificationRead(request: Request): Promise<Response> { return getRuntime().communications.markRead(request); }
export function handlePortalCommunications(request: Request): Promise<Response> { return getRuntime().portalCommunications(request); }

export function handleNotificationPreferencesGet(request: Request): Promise<Response> { return getRuntime().notificationPreferences.get(request); }
export function handleNotificationPreferencesUpdate(request: Request): Promise<Response> { return getRuntime().notificationPreferences.update(request); }

export function handleParentMessages(request:Request):Promise<Response>{return getRuntime().privateMessages.parent(request);}
export function handleSchoolMessages(request:Request):Promise<Response>{return getRuntime().privateMessages.staffList(request);}
export function handleSchoolMessageReply(request:Request):Promise<Response>{return getRuntime().privateMessages.staffReply(request);}

export function handleStaffList(request: Request): Promise<Response> { return getRuntime().staff.list(request); }
export function handleStaffCreate(request: Request): Promise<Response> { return getRuntime().staff.create(request); }
export function handleStaffUpdate(request: Request): Promise<Response> { return getRuntime().staff.update(request); }

export function handleStaffContractsList(request: Request): Promise<Response> { return getRuntime().staffContracts.list(request); }
export function handleStaffContractCreate(request: Request): Promise<Response> { return getRuntime().staffContracts.create(request); }
export function handleStaffContractUpdate(request: Request): Promise<Response> { return getRuntime().staffContracts.update(request); }
export function handleStaffContractHistory(request: Request): Promise<Response> { return getRuntime().staffContracts.history(request); }

export function handleStaffAttendanceList(request: Request): Promise<Response> { return getRuntime().staffAttendance.list(request); }
export function handleStaffAttendanceCreate(request: Request): Promise<Response> { return getRuntime().staffAttendance.create(request); }
export function handleStaffAttendanceUpdate(request: Request): Promise<Response> { return getRuntime().staffAttendance.update(request); }

export function handleStaffPayrollList(r:Request):Promise<Response>{return getRuntime().staffPayroll.list(r);}
export function handleStaffPayrollProfile(r:Request):Promise<Response>{return getRuntime().staffPayroll.profile(r);}
export function handleStaffPayrollRules(r:Request):Promise<Response>{return getRuntime().staffPayroll.configure(r);}
export function handleStaffPayrollGenerate(r:Request):Promise<Response>{return getRuntime().staffPayroll.generate(r);}
export function handleStaffPayrollTransition(r:Request):Promise<Response>{return getRuntime().staffPayroll.transition(r);}

export function handleReportStatistics(request: Request): Promise<Response> { return getRuntime().reports.dashboard(request); }
export function handleReportAcademicYears(request: Request): Promise<Response> { return getRuntime().reports.academicYears(request); }

export function handleSyncDeviceList(request: Request): Promise<Response> { return getRuntime().syncDevices.list(request); }
export function handleSyncDeviceRegister(request: Request): Promise<Response> { return getRuntime().syncDevices.register(request); }
export function handleSyncDeviceRevoke(request: Request): Promise<Response> { return getRuntime().syncDevices.revoke(request); }

export function handleSyncPush(request: Request): Promise<Response> { return getRuntime().syncPush(request); }
export function handleSyncPull(request: Request): Promise<Response> { return getRuntime().syncPull(request); }
export function handleSyncSnapshot(request: Request): Promise<Response> { return getRuntime().syncSnapshot(request); }


let onboardingPrisma: PrismaClient | undefined;
let onboardingHandler: ((request: Request) => Promise<Response>) | undefined;

/** Dedicated first-run path; it never reuses the tenant runtime or auth pool. */
export function handleInitialSchoolOnboarding(request: Request): Promise<Response> {
  if (!onboardingHandler) {
    const onboardingDatabaseUrl = requiredEnv("ONBOARDING_DATABASE_URL");
    onboardingPrisma = new PrismaClient({ datasources: { db: { url: onboardingDatabaseUrl } } });
    onboardingHandler = createInitialSchoolOnboardingHandler(onboardingPrisma);
  }
  return onboardingHandler(request);
}

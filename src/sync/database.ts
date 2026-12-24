/** Shared IndexedDB schema contract for the scoped synchronization database. */
export const SYNC_DATABASE_VERSION = 12;

export const SYNC_OBJECT_STORE_NAMES = [
  "outbox",
  "students",
  "campuses",
  "academic-years",
  "school-catalog",
  "enrollments",
  "attendance-sheets",
  "assessments",
  "report-cards",
  "report-card-staging",
  "sync-meta",
] as const;

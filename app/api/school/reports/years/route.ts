import { handleReportAcademicYears } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return handleReportAcademicYears(request);
}

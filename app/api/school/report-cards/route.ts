import { handleReportCardsHistory, handleReportCardsIssue, handleReportCardsPreview } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return new URL(request.url).searchParams.get("history") === "1"
    ? handleReportCardsHistory(request)
    : handleReportCardsPreview(request);
}
export async function POST(request: Request) { return handleReportCardsIssue(request); }

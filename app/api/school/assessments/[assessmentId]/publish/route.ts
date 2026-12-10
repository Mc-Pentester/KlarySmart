import { handleAssessmentPublish } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) { return handleAssessmentPublish(request); }

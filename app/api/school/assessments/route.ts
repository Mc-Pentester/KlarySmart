import { handleAssessmentsList, handleAssessmentCreate } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return handleAssessmentsList(request); }
export async function POST(request: Request) { return handleAssessmentCreate(request); }

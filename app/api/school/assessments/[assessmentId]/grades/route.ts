import { handleAssessmentGradesList, handleAssessmentGradesSave } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return handleAssessmentGradesList(request); }
export async function PUT(request: Request) { return handleAssessmentGradesSave(request); }

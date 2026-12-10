import { handleSubjectsList, handleSubjectCreate } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return handleSubjectsList(request); }
export async function POST(request: Request) { return handleSubjectCreate(request); }

import { handleAttendanceCreate, handleAttendanceList, handleAttendanceUpdate } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return handleAttendanceList(request); }
export async function POST(request: Request) { return handleAttendanceCreate(request); }
export async function PATCH(request: Request) { return handleAttendanceUpdate(request); }

import { handleClassSubjectsList, handleClassSubjectAssign, handleClassSubjectDelete } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return handleClassSubjectsList(request); }
export async function POST(request: Request) { return handleClassSubjectAssign(request); }
export async function DELETE(request: Request) { return handleClassSubjectDelete(request); }

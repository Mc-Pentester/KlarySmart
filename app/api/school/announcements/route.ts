import { handleAnnouncementsList, handleAnnouncementCreate, handleAnnouncementDraftUpdate } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request): Promise<Response> { return handleAnnouncementsList(request); }
export async function POST(request: Request): Promise<Response> { return handleAnnouncementCreate(request); }
export async function PATCH(request: Request): Promise<Response> { return handleAnnouncementDraftUpdate(request); }

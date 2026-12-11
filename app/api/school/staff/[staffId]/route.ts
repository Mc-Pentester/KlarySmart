import { handleStaffUpdate } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request): Promise<Response> { return handleStaffUpdate(request); }

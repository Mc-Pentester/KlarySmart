import { handleAccessMemberSuspend } from "@/src/server/runtime";
export const runtime = "nodejs";
export async function PATCH(request: Request) { return handleAccessMemberSuspend(request); }

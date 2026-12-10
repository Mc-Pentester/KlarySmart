import { handleAccessMemberUpdate, handleAccessMemberSuspend } from "@/src/server/runtime";
export const runtime = "nodejs";
export async function PATCH(request: Request) {
  const body = await request.clone().json().catch(() => null) as { status?: unknown } | null;
  return body?.status === "SUSPENDED" ? handleAccessMemberSuspend(request) : handleAccessMemberUpdate(request);
}

import { handleAccessRoleAssign } from "@/src/server/runtime";
export const runtime = "nodejs";
export async function POST(request: Request) { return handleAccessRoleAssign(request); }
export async function DELETE(request: Request) {
  const { handleAccessRoleUnassign } = await import("@/src/server/runtime");
  return handleAccessRoleUnassign(request);
}

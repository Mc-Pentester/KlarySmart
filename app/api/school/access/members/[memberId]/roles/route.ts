import { handleAccessRoleAssign } from "@/src/server/runtime";
export const runtime = "nodejs";
export async function POST(request: Request) { return handleAccessRoleAssign(request); }

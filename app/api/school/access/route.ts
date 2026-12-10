import { handleAccessList, handleAccessRoleCreate } from "@/src/server/runtime";
export const runtime = "nodejs";
export async function GET(request: Request) { return handleAccessList(request); }
export async function POST(request: Request) { return handleAccessRoleCreate(request); }

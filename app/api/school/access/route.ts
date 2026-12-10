import { handleAccessList, handleAccessBootstrap, handleAccessRoleCreate } from "@/src/server/runtime";
export const runtime = "nodejs";
export async function GET(request: Request) { return handleAccessList(request); }
export async function POST(request: Request) {
  const path = new URL(request.url).pathname;
  return path.endsWith("/bootstrap") ? handleAccessBootstrap(request) : handleAccessRoleCreate(request);
}

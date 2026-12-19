import { handleCampusDelete, handleCampusRename } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request): Promise<Response> { return handleCampusRename(request); }
export async function DELETE(request: Request): Promise<Response> { return handleCampusDelete(request); }

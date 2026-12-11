import { handleSyncDeviceRevoke } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function DELETE(request: Request) { return handleSyncDeviceRevoke(request); }

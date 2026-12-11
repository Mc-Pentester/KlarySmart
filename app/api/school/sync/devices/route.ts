import { handleSyncDeviceList, handleSyncDeviceRegister } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return handleSyncDeviceList(request); }
export async function POST(request: Request) { return handleSyncDeviceRegister(request); }

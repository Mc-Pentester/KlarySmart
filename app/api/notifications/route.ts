import { handleNotificationsInbox } from "@/src/server/runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request): Promise<Response> { return handleNotificationsInbox(request); }

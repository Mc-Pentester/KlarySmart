import {handleClassUpdate} from "@/src/server/runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function PATCH(request:Request){return handleClassUpdate(request);}

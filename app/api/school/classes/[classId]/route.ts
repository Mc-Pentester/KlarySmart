import {handleClassDelete,handleClassUpdate} from "@/src/server/runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function PATCH(request:Request){return handleClassUpdate(request);}
export async function DELETE(request:Request){return handleClassDelete(request);}

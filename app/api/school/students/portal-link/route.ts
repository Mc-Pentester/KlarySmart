import { handleStudentPortalLink,handleStudentPortalUnlink } from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request):Promise<Response>{return handleStudentPortalLink(request);}
export async function DELETE(request:Request):Promise<Response>{return handleStudentPortalUnlink(request);}

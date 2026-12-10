import { handleParentPortalLink, handleParentPortalUnlink } from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request):Promise<Response>{return handleParentPortalLink(request);}
export async function DELETE(request:Request):Promise<Response>{return handleParentPortalUnlink(request);}

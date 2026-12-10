import {handlePortalCommunications} from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request):Promise<Response>{return handlePortalCommunications(request);}
export async function PATCH(request:Request):Promise<Response>{return handlePortalCommunications(request);}

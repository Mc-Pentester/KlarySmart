import { handleGuardianRegistryDetach } from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function DELETE(request:Request):Promise<Response>{return handleGuardianRegistryDetach(request);}

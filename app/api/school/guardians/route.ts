import { handleGuardianRegistryList, handleGuardianRegistryCreate } from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request):Promise<Response>{return handleGuardianRegistryList(request);}
export async function POST(request:Request):Promise<Response>{return handleGuardianRegistryCreate(request);}

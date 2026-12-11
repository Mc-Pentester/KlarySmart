import { handleStaffContractCreate, handleStaffContractsList } from "@/src/server/runtime";
export const runtime="nodejs"; export const dynamic="force-dynamic";
export async function GET(request:Request):Promise<Response>{return handleStaffContractsList(request);}
export async function POST(request:Request):Promise<Response>{return handleStaffContractCreate(request);}

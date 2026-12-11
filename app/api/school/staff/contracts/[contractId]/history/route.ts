import { handleStaffContractHistory } from "@/src/server/runtime";
export const runtime="nodejs"; export const dynamic="force-dynamic";
export async function GET(request:Request):Promise<Response>{return handleStaffContractHistory(request);}

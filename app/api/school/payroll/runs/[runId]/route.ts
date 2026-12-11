import {handleStaffPayrollTransition} from "@/src/server/runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function PATCH(r:Request){return handleStaffPayrollTransition(r);}
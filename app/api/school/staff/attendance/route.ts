import {handleStaffAttendanceList,handleStaffAttendanceCreate,handleStaffAttendanceUpdate} from "@/src/server/runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(request:Request):Promise<Response>{return handleStaffAttendanceList(request);}
export async function POST(request:Request):Promise<Response>{return handleStaffAttendanceCreate(request);}
export async function PATCH(request:Request):Promise<Response>{return handleStaffAttendanceUpdate(request);}

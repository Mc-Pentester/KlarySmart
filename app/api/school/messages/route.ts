import {handleSchoolMessages,handleSchoolMessageReply} from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request):Promise<Response>{return handleSchoolMessages(request);}
export async function POST(request:Request):Promise<Response>{return handleSchoolMessageReply(request);}

export async function PATCH(request:Request):Promise<Response>{return handleSchoolMessageReply(request);}

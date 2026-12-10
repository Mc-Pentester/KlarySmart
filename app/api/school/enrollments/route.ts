import {handleEnrollmentsList,handleEnrollmentCreate} from "@/src/server/runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(request:Request){return handleEnrollmentsList(request);}
export async function POST(request:Request){return handleEnrollmentCreate(request);}

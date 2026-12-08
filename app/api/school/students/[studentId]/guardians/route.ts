import { handleStudentGuardiansList, handleStudentGuardianCreate } from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request):Promise<Response>{return handleStudentGuardiansList(request);}
export async function POST(request:Request):Promise<Response>{return handleStudentGuardianCreate(request);}

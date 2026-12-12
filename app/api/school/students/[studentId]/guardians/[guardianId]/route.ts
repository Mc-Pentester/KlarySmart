import { handleStudentGuardianRemove, handleStudentGuardianUpdate } from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function PATCH(request:Request):Promise<Response>{return handleStudentGuardianUpdate(request);}
export async function DELETE(request:Request):Promise<Response>{return handleStudentGuardianRemove(request);}

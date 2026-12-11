import { handleStudentUpdate, handleStudentDelete } from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function PATCH(request:Request):Promise<Response>{return handleStudentUpdate(request);}
export async function DELETE(request:Request):Promise<Response>{return handleStudentDelete(request);}

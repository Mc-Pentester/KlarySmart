import {handleClassesList,handleClassCreate} from "@/src/server/runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(request:Request){return handleClassesList(request);}
export async function POST(request:Request){return handleClassCreate(request);}

import {handleTimetableList,handleTimetableCreate} from "@/src/server/runtime";
export const dynamic="force-dynamic";
export async function GET(r:Request){return handleTimetableList(r);}
export async function POST(r:Request){return handleTimetableCreate(r);}

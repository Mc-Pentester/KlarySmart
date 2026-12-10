import {handleTeachersList,handleTeacherCreate} from "@/src/server/runtime";
export async function GET(r:Request){return handleTeachersList(r);}
export async function POST(r:Request){return handleTeacherCreate(r);}

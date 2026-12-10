import {handleTimetableUpdate} from "@/src/server/runtime";
export async function PATCH(r:Request){return handleTimetableUpdate(r);}

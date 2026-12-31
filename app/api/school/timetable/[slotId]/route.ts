import {handleTimetableDelete,handleTimetableUpdate} from "@/src/server/runtime";
export async function PATCH(r:Request){return handleTimetableUpdate(r);}
export async function DELETE(r:Request){return handleTimetableDelete(r);}

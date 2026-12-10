import {handleRoomsList,handleRoomCreate} from "@/src/server/runtime";
export async function GET(r:Request){return handleRoomsList(r);}
export async function POST(r:Request){return handleRoomCreate(r);}

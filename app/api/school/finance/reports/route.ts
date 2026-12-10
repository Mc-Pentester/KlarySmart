import {handleFinanceReport} from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(r:Request){return handleFinanceReport(r);}

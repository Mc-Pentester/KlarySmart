import {handleFinanceDashboard,handleFinanceAccountCreate,handleFinanceFeeCreate,handleFinanceInvoiceCreate,handleFinancePaymentCreate,handleFinanceExpenseCreate} from "@/src/server/runtime";
export const dynamic="force-dynamic";
export async function GET(r:Request){return handleFinanceDashboard(r);}
export async function POST(r:Request){const b=await r.clone().json().catch(()=>null);switch(b?.action){case "account":return handleFinanceAccountCreate(r);case "fee":return handleFinanceFeeCreate(r);case "invoice":return handleFinanceInvoiceCreate(r);case "payment":return handleFinancePaymentCreate(r);case "expense":return handleFinanceExpenseCreate(r);default:return Response.json({error:"Action financière inconnue."},{status:400});}}

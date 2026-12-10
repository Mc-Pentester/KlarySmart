import {handleFinanceDashboard,handleFinanceAccountCreate,handleFinanceFeeCreate,handleFinanceInvoiceCreate,handleFinancePaymentCreate,handleFinanceExpenseCreate} from "@/src/server/runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(r:Request){return handleFinanceDashboard(r);}
export async function POST(r:Request){
 const body=await r.clone().json().catch(()=>null);
 if(!body||typeof body!=="object"||Array.isArray(body)||typeof body.action!=="string")return Response.json({error:"Requête financière invalide."},{status:400});
 const {action,...payload}=body as Record<string,unknown>;
 const forwarded=new Request(r.url,{method:"POST",headers:r.headers,body:JSON.stringify(payload)});
 switch(action){case "account":return handleFinanceAccountCreate(forwarded);case "fee":return handleFinanceFeeCreate(forwarded);case "invoice":return handleFinanceInvoiceCreate(forwarded);case "payment":return handleFinancePaymentCreate(forwarded);case "expense":return handleFinanceExpenseCreate(forwarded);default:return Response.json({error:"Action financière inconnue."},{status:400});}
}

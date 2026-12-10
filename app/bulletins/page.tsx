import { requireServerSession } from "@/src/server/runtime";
import { ReportCardsManager } from "./report-cards-manager";
export const dynamic = "force-dynamic";
export default async function ReportCardsPage() { await requireServerSession(); return <ReportCardsManager />; }

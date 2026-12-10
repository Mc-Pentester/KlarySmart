import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { ReportCardsManager } from "./report-cards-manager";
export const dynamic = "force-dynamic";
export default async function ReportCardsPage() {
  await requireServerSession();
  return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Bulletins scolaires</strong></div><div className="top-actions"><span className="date-label">Suivi académique</span></div></header><div className="content"><ReportCardsManager/></div></main></div>;
}

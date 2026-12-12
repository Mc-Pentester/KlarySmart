import { Sidebar } from "./components/sidebar";
import { DashboardOverview } from "./dashboard/dashboard-overview";
import { requireServerSession } from "@/src/server/runtime";

export default async function DashboardPage() {
  await requireServerSession();
  return (
    <div className="app-shell">
      <Sidebar />
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">Établissement <span aria-hidden="true">/</span> <strong>Vue d'ensemble</strong></div>
          <div className="top-actions"><span className="date-label">Espace de pilotage scolaire</span></div>
        </header>
        <div className="content"><DashboardOverview /></div>
      </main>
    </div>
  );
}

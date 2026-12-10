import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { GradesManager } from "./grades-manager";
export default async function GradesPage(){
 await requireServerSession();
 return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Notes & évaluations</strong></div><div className="top-actions"><span className="date-label">Suivi académique</span></div></header><div className="content"><p className="eyebrow">RÉSULTATS SCOLAIRES</p><h1>Notes & évaluations</h1><p className="subtitle">Organisez les matières, planifiez les évaluations et saisissez les résultats de chaque classe.</p><GradesManager/></div></main></div>;
}

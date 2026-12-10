import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { AttendanceManager } from "./attendance-manager";
export default async function AttendancePage() {
  await requireServerSession();
  return <div className="app-shell"><Sidebar /><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Présences & absences</strong></div><div className="top-actions"><span className="date-label">Suivi quotidien</span></div></header><div className="content"><p className="eyebrow">SUIVI DE LA SCOLARITÉ</p><h1>Présences & absences</h1><p className="subtitle">Effectuez l'appel par classe, suivez les retards et conservez l'historique des absences.</p><AttendanceManager /></div></main></div>;
}

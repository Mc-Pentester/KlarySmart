import {Sidebar} from "../components/sidebar";
import {requireServerSession} from "@/src/server/runtime";
import {StaffAttendanceManager} from "./staff-attendance-manager";
export const dynamic="force-dynamic";
export default async function StaffAttendancePage(){await requireServerSession();return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Présences du personnel</strong></div><div className="top-actions"><span className="date-label">Ressources humaines</span></div></header><div className="content"><p className="eyebrow">GESTION DES RESSOURCES HUMAINES</p><h1>Présences du personnel</h1><p className="subtitle">Suivez les présences, absences, retards, congés et heures de pointage de votre équipe.</p><StaffAttendanceManager/></div></main></div>;}

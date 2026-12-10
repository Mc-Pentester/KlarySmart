import {Sidebar} from "../components/sidebar";
import {requireServerSession} from "@/src/server/runtime";
import {TimetableManager} from "./timetable-manager";
export const dynamic="force-dynamic";
export default async function TimetablePage(){await requireServerSession();return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Emploi du temps</strong></div><div className="top-actions"><span className="date-label">Organisation pédagogique</span></div></header><div className="content"><p className="eyebrow">PLANIFICATION DES COURS</p><h1>Emploi du temps</h1><p className="subtitle">Planifiez les cours, affectez les enseignants et les salles, et évitez les conflits d’horaires.</p><TimetableManager/></div></main></div>;}

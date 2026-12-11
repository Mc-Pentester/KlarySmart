import {Sidebar} from "../components/sidebar";
import {requireServerSession} from "@/src/server/runtime";
import {ReportsManager} from "./reports-manager";
export const dynamic="force-dynamic";
export default async function ReportsPage(){await requireServerSession();return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Rapports et statistiques</strong></div><div className="top-actions"><span className="date-label">Pilotage de l'établissement</span></div></header><div className="content"><p className="eyebrow">PHASE 10 · RAPPORTS ET STATISTIQUES</p><h1>Rapports et statistiques</h1><p className="subtitle">Une lecture consolidée des indicateurs académiques, financiers et administratifs de votre établissement.</p><ReportsManager/></div></main></div>;}

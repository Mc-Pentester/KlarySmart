import {Sidebar} from "../components/sidebar";
import {requireServerSession} from "@/src/server/runtime";
import {ClassManager} from "./class-manager";
export default async function ClassesPage(){await requireServerSession();return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Classes & affectations</strong></div><div className="top-actions"><span className="date-label">Organisation académique</span></div></header><div className="content"><p className="eyebrow">ORGANISATION SCOLAIRE</p><h1>Classes & affectations</h1><p className="subtitle">Organisez les années scolaires, les classes et les inscriptions des élèves.</p><ClassManager/></div></main></div>;}

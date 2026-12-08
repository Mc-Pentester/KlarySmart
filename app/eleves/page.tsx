import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { StudentManager } from "./student-manager";

export default async function StudentsPage(){
 await requireServerSession();
 return <div className="app-shell"><Sidebar/><main className="main-area">
  <header className="topbar"><div className="breadcrumb">Établissement <span aria-hidden="true">/</span> <strong>Élèves</strong></div><div className="top-actions"><span className="date-label">Registre scolaire</span></div></header>
  <div className="content"><p className="eyebrow">VIE SCOLAIRE</p><h1>Gestion des élèves</h1><p className="subtitle">Registre des inscriptions, dossiers individuels et responsables légaux.</p><StudentManager/></div>
 </main></div>;
}

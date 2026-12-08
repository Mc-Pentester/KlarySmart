import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { CampusManager } from "./campus-manager";

export default async function CampusPage() {
  await requireServerSession();
  return <div className="app-shell"><Sidebar /><main className="main-area">
    <header className="topbar"><div className="breadcrumb">Établissement <span aria-hidden="true">/</span> <strong>Campus</strong></div><div className="top-actions"><span className="date-label">Organisation scolaire</span></div></header>
    <div className="content"><p className="eyebrow">ORGANISATION</p><h1>Campus</h1><p className="subtitle">Gérez les différents emplacements de votre établissement.</p><CampusManager /></div>
  </main></div>;
}

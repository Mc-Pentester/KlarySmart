import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { AccessManager } from "./access-manager";
export default async function UsersPage() {
  await requireServerSession();
  return <div className="app-shell"><Sidebar/><main className="main-area">
    <header className="topbar"><div className="breadcrumb">Établissement <span aria-hidden="true">/</span> <strong>Utilisateurs & accès</strong></div><div className="top-actions"><span className="date-label">Administration</span></div></header>
    <div className="content"><p className="eyebrow">SÉCURITÉ DE L’ÉTABLISSEMENT</p><h1>Utilisateurs & permissions</h1><p className="subtitle">Administrez les membres, les rôles et les droits d’accès de votre établissement.</p><AccessManager/></div>
  </main></div>;
}

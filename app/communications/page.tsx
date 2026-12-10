import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { AnnouncementsManager } from "./announcements-manager";
import { SchoolMessagesManager } from "./messages-manager";
import { StaffNotificationsCenter } from "./notifications-center";

export default async function CommunicationsPage() {
  await requireServerSession();
  return <div className="app-shell"><Sidebar /><main className="main-area">
    <header className="topbar"><div className="breadcrumb">Établissement / <strong>Communications</strong></div><div className="top-actions"><span className="date-label">Annonces & notifications</span></div></header>
    <div className="content"><p className="eyebrow">COMMUNICATION SCOLAIRE</p><h1>Communications</h1>
      <p className="subtitle">Informez les parents et les élèves depuis un espace unique. Les annonces sont enregistrées en brouillon et ne sont envoyées qu'après publication.</p>
      <StaffNotificationsCenter />
      <AnnouncementsManager />
      <SchoolMessagesManager />
    </div>
  </main></div>;
}

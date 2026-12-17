import { Sidebar } from "../components/sidebar";
import { StudentManager } from "../eleves/student-manager";

export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <div className="app-shell">
      <Sidebar />
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            Établissement <span aria-hidden="true">/</span>{" "}
            <strong>Élèves</strong>
          </div>
          <div className="top-actions">
            <span className="date-label">Mode hors ligne · Données locales</span>
          </div>
        </header>

        <div className="content">
          <div className="status-banner" role="status">
            <span className="status-symbol" aria-hidden="true">↻</span>
            <div>
              <strong>Registre local</strong>
              <p className="subtitle">
                Le registre utilise la copie locale chiffrée de cet appareil.
                Les modifications seront mises en attente jusqu’à la reprise du service.
              </p>
            </div>
          </div>

          <p className="eyebrow">VIE SCOLAIRE</p>
          <h1>Gestion des élèves</h1>
          <p className="subtitle">
            Registre des inscriptions, dossiers individuels et responsables légaux.
          </p>

          <StudentManager offlineMode />
        </div>
      </main>
    </div>
  );
}

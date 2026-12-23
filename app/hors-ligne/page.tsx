import { Sidebar } from "../components/sidebar";
import { StudentManager } from "../eleves/student-manager";
import { OfflineEnrollmentManager } from "../classes/offline-enrollment-manager";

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
          <p className="eyebrow">VIE SCOLAIRE</p>
          <h1>Gestion des élèves</h1>
          <p className="subtitle">
            Registre des inscriptions, dossiers individuels et responsables légaux.
          </p>

          <div className="status-banner" role="status">
            <span className="status-symbol" aria-hidden="true">↻</span>
            <div>
              <strong>Registre local · Mode hors ligne</strong>
              <p className="subtitle">
                Les données sont lues depuis la copie locale chiffrée. Les modifications
                seront mises en attente jusqu’à la reprise du service.
              </p>
            </div>
          </div>

          <nav className="offline-module-links" aria-label="Modules hors ligne">
            <a href="#offline-students">Élèves</a>
            <a href="#offline-enrollments">Classes & affectations</a>
          </nav>
          <section id="offline-students" aria-label="Gestion des élèves">
            <StudentManager offlineMode />
          </section>
          <section id="offline-enrollments" aria-label="Classes et affectations">
            <OfflineEnrollmentManager />
          </section>
        </div>
      </main>
    </div>
  );
}

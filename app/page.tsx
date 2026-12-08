import { Sidebar } from "./components/sidebar";

const metrics = [
  { label: "Élèves inscrits", icon: "♙", note: "Effectif de l'établissement" },
  { label: "Présence aujourd'hui", icon: "◷", note: "Taux calculé sur les présences saisies" },
  { label: "Paiements reçus", icon: "＄", note: "Total de la période sélectionnée" },
  { label: "Classes actives", icon: "▦", note: "Classes ouvertes pour l'année scolaire" },
];

const shortcuts = [
  { label: "Inscrire un élève", icon: "＋", href: "/eleves" },
  { label: "Faire l'appel", icon: "✓", href: "/presences" },
  { label: "Saisir des notes", icon: "▤", href: "/notes" },
  { label: "Consulter les finances", icon: "＄", href: "/finances" },
];

export default function DashboardPage() {
  return (
    <div className="app-shell">
      <Sidebar />
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">Établissement <span aria-hidden="true">/</span> <strong>Vue d'ensemble</strong></div>
          <div className="top-actions"><span className="date-label">Espace de pilotage scolaire</span><button className="icon-button" aria-label="Notifications">♧</button></div>
        </header>
        <div className="content">
          <div className="page-heading">
            <div><p className="eyebrow">TABLEAU DE BORD</p><h1>Bonjour, bienvenue 👋</h1><p className="subtitle">Voici la vue d'ensemble de votre établissement scolaire.</p></div>
            <button className="primary-button" type="button" onClick={undefined}>＋ Nouvelle inscription</button>
          </div>
          <section className="status-banner" aria-label="État du système">
            <span className="status-symbol">⌁</span>
            <div><strong>Votre espace KlarySmart est prêt à être configuré</strong><p>Les données de l'établissement apparaîtront ici une fois la connexion aux services scolaires activée.</p></div>
          </section>
          <div className="section-heading"><h2>Indicateurs de l'établissement</h2><span>Données réelles · aucune valeur de démonstration</span></div>
          <section className="metrics" aria-label="Indicateurs scolaires">
            {metrics.map((metric) => <article className="metric-card" key={metric.label}><div className="metric-top"><span>{metric.label}</span><span className="metric-icon">{metric.icon}</span></div><div className="metric-value">—</div><div className="metric-foot">{metric.note} · En attente de connexion</div></article>)}
          </section>
          <div className="dashboard-grid">
            <section className="panel"><div className="panel-head"><h3>Activité de l'établissement</h3><span>Vue chronologique</span></div><div className="empty-chart"><div><strong>Aucune donnée à afficher pour le moment</strong>Les inscriptions, présences et paiements alimenteront ce graphique.</div></div></section>
            <section className="panel"><div className="panel-head"><h3>Activité récente</h3><span>Dernières opérations</span></div><div className="activity-empty"><span className="activity-mark">◷</span><p>Aucune activité enregistrée.<br/>Les événements apparaîtront après activation des modules.</p></div><div className="activity-empty"><span className="activity-mark">✓</span><p>Les actions sensibles seront journalisées et consultables selon vos permissions.</p></div></section>
          </div>
          <div className="section-heading"><h2>Accès rapides</h2><span>Modules scolaires</span></div>
          <section className="quick-grid">{shortcuts.map((item) => <a className="quick-link" href={item.href} key={item.href}><span className="quick-icon">{item.icon}</span>{item.label}<span aria-hidden="true" style={{marginLeft:"auto"}}>→</span></a>)}</section>
        </div>
      </main>
    </div>
  );
}

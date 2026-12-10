import { LogoutButton } from "./logout-button";

const navigation = [
  { title: "Vue d'ensemble", href: "/", icon: "⌂" },
  { title: "Élèves", href: "/eleves", icon: "♙" },
  { title: "Présences", href: "/presences", icon: "◷" },
  { title: "Notes & évaluations", href: "/notes", icon: "▤" },
  { title: "Finances", href: "/finances", icon: "＄" },
  { title: "Campus", href: "/campus", icon: "⌂" },
  { title: "Classes & affectations", href: "/classes", icon: "▦" },
];

export function Sidebar() {
  return (
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="KlarySmart accueil">
        <img className="brand-logo" src="/brand/klarysmart-logo.svg" alt="KlarySmart — La gestion scolaire, intelligemment simplifiée." />
      </a>
      <div className="school-switcher">
        <span className="school-avatar">É</span>
        <span><strong>Mon établissement</strong><small>Espace établissement</small></span>
        <span className="switch-chevron">⌄</span>
      </div>
      <p className="nav-caption">ESPACE DE TRAVAIL</p>
      <nav aria-label="Navigation principale">
        {navigation.map((item, index) => (
          <a className={index === 0 ? "nav-link active" : "nav-link"} href={item.href} key={item.href}>
            <span className="nav-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.title}</span>
            {index === 0 ? <span className="active-dot" /> : null}
          </a>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="connection"><span className="connection-dot" /><span><strong>Mode local</strong><small>Synchronisation cloud facultative</small></span></div>
        <a className="nav-link settings-link" href="/parametres"><span className="nav-icon">⚙</span><span>Paramètres</span></a>
        <div className="profile"><span className="profile-avatar">AD</span><span><strong>Compte connecté</strong><small>Session active</small></span><span className="profile-menu">•••</span><LogoutButton /></div>
      </div>
    </aside>
  );
}

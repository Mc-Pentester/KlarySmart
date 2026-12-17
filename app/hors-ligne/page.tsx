export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
      <section className="panel" style={{ maxWidth: 560, width: "100%", padding: 32, textAlign: "center" }}>
        <p className="eyebrow">KlarySmart · Mode hors ligne</p>
        <h1>Connexion indisponible</h1>
        <p className="subtitle" style={{ lineHeight: 1.7, marginTop: 16 }}>
          Le serveur de votre établissement ou Internet est momentanément inaccessible.
          Le registre des élèves reste disponible hors ligne après une première synchronisation.
        </p>
        <p className="subtitle" style={{ lineHeight: 1.7 }}>
          Pour les autres modules, rétablissez la connexion puis rechargez la page.
        </p>
        <a className="primary-button" href="/" style={{ display: "inline-block", marginTop: 12 }}>
          Réessayer
        </a>
      </section>
    </main>
  );
}

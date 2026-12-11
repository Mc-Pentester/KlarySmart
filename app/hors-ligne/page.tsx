export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main className="page-shell" style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
      <section className="panel" style={{ maxWidth: 560, width: "100%", padding: 32, textAlign: "center" }}>
        <p className="eyebrow">KlarySmart · Mode hors ligne</p>
        <h1>Connexion indisponible</h1>
        <p>
          Le serveur de votre établissement ou Internet est momentanément inaccessible.
          Vos données scolaires ne sont pas mises en cache sur cet appareil par cette
          version de KlarySmart.
        </p>
        <p>Rétablissez la connexion puis rechargez la page pour reprendre votre travail.</p>
        <button className="button button-primary" type="button" onClick={() => window.location.reload()}>
          Réessayer
        </button>
      </section>
    </main>
  );
}

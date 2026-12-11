export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
      <section className="panel" style={{ maxWidth: 560, width: "100%", padding: 32, textAlign: "center" }}>
        <p className="eyebrow">KlarySmart · Mode hors ligne</p>
        <h1>Connexion indisponible</h1>
        <p className="subtitle" style={{ lineHeight: 1.7, marginTop: 16 }}>
          Le serveur de votre établissement ou Internet est momentanément inaccessible.
          Cette version ne conserve pas encore les données scolaires sur cet appareil.
        </p>
        <p className="subtitle" style={{ lineHeight: 1.7 }}>
          Rétablissez la connexion puis rechargez la page pour reprendre votre travail.
        </p>
        <button className="primary-button" type="button" onClick={() => window.location.reload()}>
          Réessayer
        </button>
      </section>
    </main>
  );
}

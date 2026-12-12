"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";

export default function InitialisationPage() {
  const [organizationName, setOrganizationName] = useState("");
  const [organizationSlug, setOrganizationSlug] = useState("");
  const [administratorName, setAdministratorName] = useState("");
  const [administratorEmail, setAdministratorEmail] = useState("");
  const [password, setPassword] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/onboarding/initial-school", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationName, organizationSlug, administratorName,
          administratorEmail, password, setupToken,
        }),
        credentials: "same-origin",
        cache: "no-store",
      });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) {
        setError(result?.error ?? "Initialisation impossible. Vérifiez les informations et réessayez.");
        return;
      }
      setPassword("");
      setSetupToken("");
      setSuccess(true);
    } catch {
      setError("Le serveur est momentanément indisponible.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-shell">
    <section className="login-brand">
      <img className="login-logo" src="/brand/klarysmart-logo.svg" alt="KlarySmart — La gestion scolaire, intelligemment simplifiée." />
      <p className="login-kicker">PREMIER DÉMARRAGE SÉCURISÉ</p>
      <h1>Votre établissement commence ici.</h1>
      <p className="login-intro">Créez l’espace de votre école et le compte de son premier responsable. Cette opération n’est possible qu’une seule fois sur une installation vierge.</p>
      <div className="login-feature"><span>✓</span> Création atomique de l’école et du responsable.</div>
      <div className="login-feature"><span>✓</span> Mot de passe protégé et droits séparés.</div>
    </section>
    <section className="login-card-wrap">
      {success ? <div className="login-card">
        <p className="eyebrow">INITIALISATION TERMINÉE</p>
        <h2>Votre école est prête.</h2>
        <p className="login-subtitle">Le premier compte responsable a été créé. Connectez-vous pour terminer l’initialisation des accès et attribuer le rôle Direction.</p>
        <Link className="primary-button login-submit" href="/connexion">Aller à la connexion <span aria-hidden="true">→</span></Link>
      </div> : <form className="login-card" onSubmit={submit}>
        <p className="eyebrow">NOUVEL ÉTABLISSEMENT</p>
        <h2>Initialisation</h2>
        <p className="login-subtitle">Le code d’initialisation est fourni par l’administrateur du serveur.</p>
        <label htmlFor="organizationName">Nom de l’établissement</label>
        <input id="organizationName" required minLength={2} maxLength={160} value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} placeholder="École Lumière" />
        <label htmlFor="organizationSlug">Identifiant de l’établissement</label>
        <input id="organizationSlug" required maxLength={63} pattern="[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?" value={organizationSlug} onChange={(event) => setOrganizationSlug(event.target.value.toLowerCase())} placeholder="ecole-lumiere" />
        <label htmlFor="administratorName">Nom du premier responsable</label>
        <input id="administratorName" required minLength={2} maxLength={160} value={administratorName} onChange={(event) => setAdministratorName(event.target.value)} placeholder="Nom complet" />
        <label htmlFor="administratorEmail">Adresse e-mail</label>
        <input id="administratorEmail" type="email" required maxLength={254} autoComplete="username" value={administratorEmail} onChange={(event) => setAdministratorEmail(event.target.value)} placeholder="direction@ecole.ht" />
        <label htmlFor="password">Mot de passe (12 caractères minimum)</label>
        <input id="password" type="password" required minLength={12} maxLength={1024} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        <label htmlFor="setupToken">Code d’initialisation du serveur</label>
        <input id="setupToken" type="password" required minLength={32} maxLength={512} autoComplete="off" value={setupToken} onChange={(event) => setSetupToken(event.target.value)} />
        {error ? <p className="login-error" role="alert">{error}</p> : null}
        <button className="primary-button login-submit" type="submit" disabled={busy}>{busy ? "Initialisation…" : "Créer mon établissement"} <span aria-hidden="true">→</span></button>
        <p className="login-footnote"><Link href="/connexion">Retour à la connexion</Link>. Le code secret n’est jamais enregistré dans le navigateur.</p>
      </form>}
    </section>
  </main>;
}

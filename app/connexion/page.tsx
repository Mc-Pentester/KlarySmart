"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function SignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [organizationSlug, setOrganizationSlug] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, organizationSlug, password }),
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { error?: string } | null;
        setError(result?.error ?? "Connexion impossible. Vérifiez vos informations et réessayez.");
        return;
      }
      window.dispatchEvent(new Event("klarysmart:auth-changed"));
      router.replace("/");
      router.refresh();
    } catch {
      setError("Le serveur est momentanément indisponible.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-shell">
    <section className="login-brand">
      <img className="login-logo" src="/brand/klarysmart-logo.svg" alt="KlarySmart — La gestion scolaire, intelligemment simplifiée." />
      <p className="login-kicker">GESTION SCOLAIRE INTELLIGENTE</p>
      <h1>Une école mieux organisée commence ici.</h1>
      <p className="login-intro">KlarySmart réunit les opérations scolaires dans un espace sécurisé, clair et accessible sur tous vos appareils.</p>
      <div className="login-feature"><span>✓</span> Vos données restent sous le contrôle de votre établissement.</div>
      <div className="login-feature"><span>✓</span> Travail local possible, services cloud facultatifs.</div>
    </section>
    <section className="login-card-wrap">
      <form className="login-card" onSubmit={submit}>
        <p className="eyebrow">ESPACE ÉTABLISSEMENT</p>
        <h2>Connexion</h2>
        <p className="login-subtitle">Connectez-vous à votre espace KlarySmart.</p>
        <label htmlFor="organizationSlug">Identifiant de l’établissement</label>
        <input id="organizationSlug" name="organizationSlug" autoComplete="organization" required maxLength={63} value={organizationSlug} onChange={(event) => setOrganizationSlug(event.target.value)} placeholder="ex. ecole-lumiere" />
        <label htmlFor="email">Adresse e-mail</label>
        <input id="email" name="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="vous@ecole.ht" />
        <label htmlFor="password">Mot de passe</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Votre mot de passe" />
        {error ? <p className="login-error" role="alert">{error}</p> : null}
        <button className="primary-button login-submit" type="submit" disabled={busy}>{busy ? "Connexion…" : "Se connecter"} <span aria-hidden="true">→</span></button>
        <p className="login-footnote">Accès réservé aux membres actifs de l’établissement. <Link href="/initialisation">Initialiser un nouvel établissement</Link>.</p>
      </form>
    </section>
  </main>;
}

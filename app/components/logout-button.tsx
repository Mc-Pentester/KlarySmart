"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("Logout request failed");
      window.dispatchEvent(new Event("klarysmart:auth-changed"));
      router.replace("/connexion"); router.refresh();
    } catch {
      setError("Impossible de fermer la session. Réessayez."); setBusy(false);
    }
  }
  return <div className="logout-control">
    <button type="button" className="logout-button" onClick={() => void logout()} disabled={busy}>
      {busy ? "Déconnexion…" : "Se déconnecter"}
    </button>
    {error ? <span className="logout-error" role="alert">{error}</span> : null}
  </div>;
}

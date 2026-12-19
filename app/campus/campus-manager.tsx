"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createScopedPwaSyncClient, readRememberedSyncScope } from "@/src/sync/client";

type Campus = { id: string; name: string; code: string; createdAt: string; syncVersion?: number; updatedAt?: string };
type ApiError = { error?: string };

export function CampusManager() {
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const loadLocal = async () => {
      const scope = readRememberedSyncScope(window.localStorage);
      if (!scope) throw new Error("Aucune copie locale de campus n’est disponible pour cet établissement.");
      const client = createScopedPwaSyncClient(scope.organizationId, scope.membershipId);
      if (!await client.isInitialized()) throw new Error("La première synchronisation doit être terminée en ligne avant la consultation hors connexion.");
      setCampuses(await client.localCampuses());
      setNotice("Mode hors ligne : consultation de la copie locale chiffrée. Les modifications nécessitent une connexion.");
    };
    try {
      if (!navigator.onLine) { await loadLocal(); return; }
      const response = await fetch("/api/school/campuses", { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as { campuses?: Campus[] } & ApiError;
      if (!response.ok) throw new Error(result.error ?? "Impossible de charger les campus.");
      setCampuses(result.campuses ?? []);
      setNotice("");
    } catch (cause) {
      if (cause instanceof TypeError) {
        try { await loadLocal(); return; } catch (localError) { cause = localError; }
      }
      setError(cause instanceof Error ? cause.message : "Erreur de chargement.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => { window.removeEventListener("online", refresh); window.removeEventListener("offline", refresh); };
  }, [load]);

  async function createCampus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!navigator.onLine) { setError("La création d’un campus nécessite une connexion Internet."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/school/campuses", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, code }),
      });
      const result = await response.json() as { campus?: Campus } & ApiError;
      if (!response.ok) throw new Error(result.error ?? "Création impossible.");
      setCampuses((current) => [...current, result.campus!].sort((a,b) => a.name.localeCompare(b.name)));
      setName(""); setCode(""); setNotice("Campus créé.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erreur de création.");
    } finally { setSaving(false); }
  }

  async function renameCampus(id: string) {
    if (!navigator.onLine) { setError("La modification d’un campus nécessite une connexion Internet."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/school/campuses/${id}`, {
        method: "PATCH", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editingName }),
      });
      const result = await response.json() as { campus?: Campus } & ApiError;
      if (!response.ok) throw new Error(result.error ?? "Modification impossible.");
      setCampuses((current) => current.map((campus) => campus.id === id ? result.campus! : campus).sort((a,b) => a.name.localeCompare(b.name)));
      setEditingId(null); setNotice("Nom du campus mis à jour.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erreur de modification.");
    } finally { setSaving(false); }
  }

  async function deleteCampus(id: string, campusName: string) {
    if (!navigator.onLine) { setError("La suppression d’un campus nécessite une connexion Internet."); return; }
    if (!window.confirm(`Supprimer le campus « ${campusName} » ? Il sera masqué des listes, mais ses références historiques seront conservées.`)) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/school/campuses/${id}`, { method: "DELETE", credentials: "same-origin" });
      const result = await response.json() as ApiError;
      if (!response.ok) throw new Error(result.error ?? "Suppression impossible.");
      setCampuses(current => current.filter(campus => campus.id !== id));
      try {
        const scope = readRememberedSyncScope(window.localStorage);
        if (scope) {
          const syncClient = createScopedPwaSyncClient(scope.organizationId, scope.membershipId);
          if (await syncClient.isInitialized()) await syncClient.removeLocalCampus(id);
        }
        setNotice("Campus supprimé logiquement. La copie locale a été actualisée; les autres appareils recevront la suppression à leur prochaine synchronisation.");
      } catch {
        setNotice("Campus supprimé logiquement. La copie locale sera actualisée lors de la prochaine synchronisation.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erreur de suppression.");
    } finally { setSaving(false); }
  }

  return <div className="campus-layout">
    <section className="campus-create panel">
      <div className="panel-head"><h3>Ajouter un campus</h3><span>Nouvel emplacement</span></div>
      <form className="campus-form" onSubmit={createCampus}>
        <label htmlFor="campus-name">Nom du campus</label>
        <input id="campus-name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. Campus principal" />
        <label htmlFor="campus-code">Code unique</label>
        <input id="campus-code" required maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._-]*" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="Ex. PRINCIPAL" />
        <button className="primary-button" type="submit" disabled={saving || !isOnline}>{!isOnline ? "Création indisponible hors ligne" : saving ? "Enregistrement…" : "＋ Créer le campus"}</button>
      </form>
    </section>
    <section className="campus-list panel">
      <div className="panel-head"><h3>Campus de l’établissement</h3><span>{campuses.length} enregistré(s)</span></div>
      {error ? <p className="campus-message error" role="alert">{error}</p> : null}
      {notice ? <p className="campus-message success" role="status">{notice}</p> : null}
      {loading ? <p className="campus-empty">Chargement des campus…</p> : campuses.length === 0 && !error ? <p className="campus-empty">Aucun campus n’a encore été créé.</p> : null}
      {!loading && campuses.map((campus) => <article className="campus-row" key={campus.id}>
        <div className="campus-symbol">⌂</div>
        <div className="campus-details">
          {editingId === campus.id ? <input aria-label="Nouveau nom du campus" maxLength={120} value={editingName} onChange={(event) => setEditingName(event.target.value)} /> : <strong>{campus.name}</strong>}
          <small>Code : {campus.code}</small>
        </div>
        {editingId === campus.id ? <div className="campus-actions"><button type="button" disabled={saving || !isOnline} onClick={() => void renameCampus(campus.id)}>Enregistrer</button><button type="button" onClick={() => setEditingId(null)}>Annuler</button></div> : <div className="campus-actions"><button className="campus-edit" type="button" disabled={!isOnline || saving} onClick={() => { setEditingId(campus.id); setEditingName(campus.name); }}>Modifier</button><button type="button" disabled={!isOnline || saving} onClick={() => void deleteCampus(campus.id, campus.name)}>Supprimer</button></div>}
      </article>)}
    </section>
  </div>;
}

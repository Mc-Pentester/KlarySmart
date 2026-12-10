"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Announcement = {
  id: string;
  title: string;
  body: string;
  audience: "ALL_FAMILIES" | "PARENTS" | "STUDENTS";
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  publishedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
};

const audienceLabels = {
  ALL_FAMILIES: "Parents et élèves",
  PARENTS: "Parents uniquement",
  STUDENTS: "Élèves uniquement",
};

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function AnnouncementsManager() {
  const [items, setItems] = useState<Announcement[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<Announcement["audience"]>("ALL_FAMILIES");
  const [expiresAt, setExpiresAt] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/school/announcements", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(response.status === 403
        ? "Votre compte ne possède pas la permission de consulter les annonces."
        : "Impossible de charger les annonces.");
      const data = await response.json() as { announcements?: Announcement[] };
      setItems(Array.isArray(data.announcements) ? data.announcements : []);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Service indisponible.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/school/announcements", {
        method: editingId ? "PATCH" : "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editingId ? { announcementId: editingId } : {}),
          title,
          body,
          audience,
          ...(editingId ? { expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null } : expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
        }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || "Création du brouillon impossible.");
      setTitle("");
      setBody("");
      setExpiresAt("");
      setAudience("ALL_FAMILIES");
      setEditingId(null);
      setNotice(editingId ? "Le brouillon a été modifié." : "Le brouillon a été enregistré.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Service indisponible.");
    } finally {
      setSaving(false);
    }
  }

  function editDraft(item: Announcement) {
    setEditingId(item.id); setTitle(item.title); setBody(item.body); setAudience(item.audience);
    setExpiresAt(item.expiresAt ? new Date(item.expiresAt).toISOString().slice(0, 16) : "");
    setNotice(""); setError(""); document.getElementById("announcement-title")?.focus();
  }
  function cancelEdit() { setEditingId(null); setTitle(""); setBody(""); setAudience("ALL_FAMILIES"); setExpiresAt(""); }
  async function mutate(id: string, action: "publish" | "archive") {
    const prompt = action === "publish"
      ? "Publier cette annonce et créer les notifications des destinataires actifs ?"
      : "Archiver cette annonce publiée ?";
    if (!window.confirm(prompt)) return;
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/school/announcements/${action}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ announcementId: id }),
      });
      const data = await response.json() as { error?: string; notificationCount?: number };
      if (!response.ok) throw new Error(data.error || "Opération impossible.");
      setNotice(action === "publish"
        ? `Annonce publiée. ${data.notificationCount ?? 0} notification(s) créée(s).`
        : "Annonce archivée.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Service indisponible.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="communications-admin">
      <section className="panel communications-compose">
        <div className="panel-head"><h2>{editingId ? "Modifier le brouillon" : "Rédiger une annonce"}</h2><span>Brouillon avant publication</span></div>
        <form onSubmit={createDraft}>
          <label htmlFor="announcement-title">Titre</label>
          <input id="announcement-title" value={title} onChange={event => setTitle(event.target.value)} maxLength={160} required />
          <label htmlFor="announcement-body">Message</label>
          <textarea id="announcement-body" value={body} onChange={event => setBody(event.target.value)} maxLength={10000} rows={6} required />
          <div className="communications-form-grid">
            <div><label htmlFor="announcement-audience">Destinataires</label>
              <select id="announcement-audience" value={audience} onChange={event => setAudience(event.target.value as Announcement["audience"])}>
                <option value="ALL_FAMILIES">Parents et élèves</option>
                <option value="PARENTS">Parents uniquement</option>
                <option value="STUDENTS">Élèves uniquement</option>
              </select>
            </div>
            <div><label htmlFor="announcement-expiry">Expiration (facultative)</label>
              <input id="announcement-expiry" type="datetime-local" value={expiresAt} onChange={event => setExpiresAt(event.target.value)} min={new Date().toISOString().slice(0, 16)} />
            </div>
          </div>
          <button className="primary-button" type="submit" disabled={saving}>{saving ? "Enregistrement…" : editingId ? "Enregistrer les modifications" : "Enregistrer le brouillon"}</button>
          {editingId ? <button type="button" disabled={saving} onClick={cancelEdit}>Annuler la modification</button> : null}
        </form>
      </section>

      {error ? <p className="parent-error" role="alert">{error}</p> : null}
      {notice ? <p className="communications-notice" role="status">{notice}</p> : null}

      <section className="panel communications-list">
        <div className="panel-head"><h2>Annonces de l’établissement</h2><span>{items.length} au total</span></div>
        {loading ? <p className="parent-muted">Chargement des annonces…</p> : items.length === 0
          ? <p className="parent-muted">Aucune annonce enregistrée.</p>
          : <div className="parent-record-list">{items.map(item => (
            <article className="communications-item" key={item.id}>
              <div className="communications-item-content">
                <div className="communications-item-heading"><strong>{item.title}</strong><span className={`communications-status status-${item.status.toLowerCase()}`}>{item.status === "DRAFT" ? "Brouillon" : item.status === "PUBLISHED" ? "Publiée" : "Archivée"}</span></div>
                <small>{audienceLabels[item.audience]} · Créée le {formatDate(item.createdAt)} · Expire le {formatDate(item.expiresAt)}</small>
                <p>{item.body}</p>
                {item.publishedAt ? <small>Publiée le {formatDate(item.publishedAt)}</small> : null}
              </div>
              <div className="communications-actions">
                {item.status === "DRAFT" ? <button type="button" disabled={busyId === item.id || saving} onClick={() => editDraft(item)}>Modifier</button> : null}
                {item.status === "DRAFT" ? <button type="button" disabled={busyId === item.id} onClick={() => void mutate(item.id, "publish")}>{busyId === item.id ? "…" : "Publier"}</button> : null}
                {item.status === "PUBLISHED" ? <button type="button" disabled={busyId === item.id} onClick={() => void mutate(item.id, "archive")}>{busyId === item.id ? "…" : "Archiver"}</button> : null}
              </div>
            </article>
          ))}</div>}
      </section>
    </div>
  );
}

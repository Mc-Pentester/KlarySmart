"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type CountRow = { status: string; count: number };
type MoneyRow = { currency: string; count: number; total: string };
type DashboardData = {
  generatedAt: string;
  academic: {
    enrollments: CountRow[];
    classes: Array<{ id: string; name: string; code: string; activeStudents: number; capacity: number | null }>;
    publishedAssessments: Array<{ status: string; assessments: number; grades: number; averageOn20: string | null }>;
  };
  financial: { payments: MoneyRow[]; expenses: MoneyRow[]; receivables: MoneyRow[] };
  administrative: { students: CountRow[]; staff: CountRow[]; attendance: CountRow[] };
};

function sum(rows: CountRow[] | undefined, statuses?: string[]) {
  return (rows ?? []).filter((row) => !statuses || statuses.includes(row.status)).reduce((total, row) => total + Number(row.count || 0), 0);
}
function money(value: string, currency: string) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  try {
    return new Intl.NumberFormat("fr-HT", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${new Intl.NumberFormat("fr-HT", { maximumFractionDigits: 0 }).format(amount)} ${currency}`;
  }
}

export function DashboardOverview() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const today = new Date().toLocaleDateString("en-CA");
      const response = await fetch(`/api/school/reports?from=${today}&to=${today}`, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const body = await response.json() as DashboardData & { error?: string };
      if (!response.ok) throw new Error(body.error || "Impossible de charger les indicateurs de l'établissement.");
      setData(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Une erreur est survenue pendant le chargement.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const activeStudents = useMemo(() => sum(data?.administrative.students, ["ACTIVE"]), [data]);
  const activeStaff = useMemo(() => sum(data?.administrative.staff, ["ACTIVE"]), [data]);
  const attendanceTotal = useMemo(() => sum(data?.administrative.attendance), [data]);
  const present = useMemo(() => sum(data?.administrative.attendance, ["PRESENT", "LATE"]), [data]);
  const attendanceRate = attendanceTotal ? Math.round((present / attendanceTotal) * 100) : null;
  const paymentTotal = data?.financial.payments ?? [];

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">TABLEAU DE BORD</p><h1>Vue d'ensemble</h1><p className="subtitle">Les indicateurs réels de votre établissement, actualisés depuis ses données scolaires.</p></div>
        <a className="primary-button" href="/eleves">＋ Gestion des élèves</a>
      </div>

      {error ? (
        <section className="dashboard-alert" role="alert">
          <div><strong>Les indicateurs ne sont pas disponibles</strong><p>{error}</p><small>Vérifiez vos droits d'accès et la connexion au serveur. Aucune donnée fictive n'est affichée.</small></div>
          <button type="button" className="dashboard-retry" onClick={() => void load()}>Réessayer</button>
        </section>
      ) : null}

      <div className="section-heading"><h2>Indicateurs de l'établissement</h2><span>{loading ? "Chargement des données…" : data ? `Données du ${new Date(data.generatedAt).toLocaleString("fr-HT")}` : "En attente"}</span></div>
      <section className="metrics" aria-label="Indicateurs scolaires" aria-busy={loading}>
        <article className="metric-card"><div className="metric-top"><span>Élèves actifs</span><span className="metric-icon">♙</span></div><div className="metric-value">{loading ? "…" : data ? activeStudents.toLocaleString("fr-HT") : "—"}</div><div className="metric-foot">Dossiers élèves actifs</div></article>
        <article className="metric-card"><div className="metric-top"><span>Présence aujourd'hui</span><span className="metric-icon">◷</span></div><div className="metric-value">{loading ? "…" : attendanceRate === null ? "—" : `${attendanceRate}%`}</div><div className="metric-foot">{loading ? "Chargement" : attendanceTotal ? `${present} présences ou retards sur ${attendanceTotal} pointages` : "Aucun pointage aujourd'hui"}</div></article>
        <article className="metric-card"><div className="metric-top"><span>Paiements reçus aujourd'hui</span><span className="metric-icon">＄</span></div><div className="metric-value metric-value-money">{loading ? "…" : paymentTotal.length ? paymentTotal.map((row) => money(row.total, row.currency)).join(" · ") : "—"}</div><div className="metric-foot">{paymentTotal.reduce((n, row) => n + Number(row.count || 0), 0)} transaction(s) enregistrée(s) aujourd'hui</div></article>
        <article className="metric-card"><div className="metric-top"><span>Classes actives</span><span className="metric-icon">▦</span></div><div className="metric-value">{loading ? "…" : data ? data.academic.classes.length.toLocaleString("fr-HT") : "—"}</div><div className="metric-foot">{data ? activeStaff.toLocaleString("fr-HT") : "—"} membre(s) du personnel actif(s)</div></article>
      </section>

      <div className="dashboard-grid dashboard-data-grid">
        <section className="panel">
          <div className="panel-head"><h3>Effectifs par statut</h3><span>Registre des élèves</span></div>
          {loading ? <p className="dashboard-empty">Chargement…</p> : data && data.administrative.students.length ? <div className="dashboard-breakdown">{data.administrative.students.map((row) => <div className="dashboard-breakdown-row" key={row.status}><span>{row.status === "ACTIVE" ? "Actifs" : row.status === "INACTIVE" ? "Inactifs" : row.status}</span><strong>{Number(row.count).toLocaleString("fr-HT")}</strong></div>)}</div> : <p className="dashboard-empty">Aucun dossier élève à afficher.</p>}
        </section>
        <section className="panel">
          <div className="panel-head"><h3>Situation financière du jour</h3><span>Par devise</span></div>
          {loading ? <p className="dashboard-empty">Chargement…</p> : paymentTotal.length ? <div className="dashboard-breakdown">{paymentTotal.map((row) => <div className="dashboard-breakdown-row" key={row.currency}><span>{row.currency} · {row.count} paiement(s)</span><strong>{money(row.total, row.currency)}</strong></div>)}</div> : <p className="dashboard-empty">Aucun paiement reçu aujourd'hui.</p>}
          <a className="dashboard-panel-link" href="/finances">Ouvrir les finances →</a>
        </section>
      </div>

      <div className="section-heading"><h2>Classes de l'établissement</h2><span>{data ? `${data.academic.classes.length} classe(s)` : "Données non disponibles"}</span></div>
      <section className="panel dashboard-classes">
        {loading ? <p className="dashboard-empty">Chargement des classes…</p> : data?.academic.classes.length ? <div className="dashboard-class-list">{data.academic.classes.slice(0, 6).map((item) => <div className="dashboard-class-row" key={item.id}><span className="dashboard-class-icon">▦</span><span className="dashboard-class-name"><strong>{item.name}</strong><small>{item.code}</small></span><span className="dashboard-class-count">{item.activeStudents} élève(s){item.capacity ? ` / ${item.capacity}` : ""}</span></div>)}</div> : <p className="dashboard-empty">Aucune classe n'est encore enregistrée. <a href="/classes">Configurer les classes →</a></p>}
      </section>

      <div className="section-heading"><h2>Accès rapides</h2><span>Modules scolaires</span></div>
      <section className="quick-grid">
        <a className="quick-link" href="/eleves"><span className="quick-icon">＋</span>Inscrire un élève<span aria-hidden="true" style={{ marginLeft: "auto" }}>→</span></a>
        <a className="quick-link" href="/presences"><span className="quick-icon">✓</span>Faire l'appel<span aria-hidden="true" style={{ marginLeft: "auto" }}>→</span></a>
        <a className="quick-link" href="/notes"><span className="quick-icon">▤</span>Saisir des notes<span aria-hidden="true" style={{ marginLeft: "auto" }}>→</span></a>
        <a className="quick-link" href="/rapports"><span className="quick-icon">▥</span>Consulter les rapports<span aria-hidden="true" style={{ marginLeft: "auto" }}>→</span></a>
      </section>
    </>
  );
}

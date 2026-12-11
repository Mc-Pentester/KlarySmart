"use client";
import { useEffect, useState } from "react";

type Row = Record<string, string | number | null>;
type AcademicYear = { id: string; name: string; startsOn: string; endsOn: string; status: string };
type Report = {
  filters: { from: string | null; to: string | null; academicYearId: string | null };
  generatedAt: string;
  academic: { enrollments: Row[]; classes: Row[]; publishedAssessments: Row[] };
  financial: { payments: Row[]; expenses: Row[]; receivables: Row[] };
  administrative: { students: Row[]; staff: Row[]; attendance: Row[] };
};

const labels: Record<string, string> = {
  status: "Statut", count: "Nombre", id: "Identifiant", name: "Classe", code: "Code",
  activeStudents: "Élèves actifs", capacity: "Capacité", assessments: "Évaluations",
  grades: "Notes enregistrées", averageOn20: "Moyenne sur 20", currency: "Devise",
  total: "Montant total", category: "Catégorie",
};
const statuses: Record<string, string> = {
  ACTIVE: "Actif", WITHDRAWN: "Désinscrit", PRESENT: "Présent", ABSENT: "Absent",
  LATE: "En retard", EXCUSED: "Excusé", ON_LEAVE: "En congé", INACTIVE: "Inactif",
  TERMINATED: "Terminé", PLANNED: "Planifiée", CLOSED: "Clôturée", PUBLISHED: "Publiée",
};
function formatDate(value: string): string { return new Date(value.slice(0, 10) + "T12:00:00").toLocaleDateString("fr-HT"); }
function display(value: unknown, key: string, row: Row): string {
  if (value === null || value === undefined) return "—";
  if (key === "status" && typeof value === "string") return statuses[value] ?? value;
  if (key === "total") return `${String(value)} ${String(row.currency ?? "")}`.trim();
  if (key === "averageOn20") return `${String(value)} / 20`;
  return String(value);
}
function Table({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className="subtitle">{empty}</p>;
  const keys = Object.keys(rows[0]);
  return <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
    <thead><tr>{keys.map(key => <th key={key} style={{ padding: 10, borderBottom: "1px solid var(--border,#ddd)" }}>{labels[key] ?? key}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{keys.map(key => <td key={key} style={{ padding: 10, borderBottom: "1px solid var(--border,#eee)" }}>{display(row[key], key, row)}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function ReportsManager() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [academicYearId, setAcademicYearId] = useState("");
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [yearsError, setYearsError] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch("/api/school/reports/years", { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Impossible de charger les années scolaires.");
        if (active) setAcademicYears(Array.isArray(data.academicYears) ? data.academicYears : []);
      })
      .catch(reason => { if (active) setYearsError(reason instanceof Error ? reason.message : "Erreur de chargement des années."); });
    return () => { active = false; };
  }, []);

  const load = async (yearOverride = academicYearId) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (yearOverride) params.set("academicYearId", yearOverride);
      const response = await fetch("/api/school/reports" + (params.size ? "?" + params.toString() : ""), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Impossible de charger les rapports.");
      setReport(data as Report);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Erreur de chargement.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(""); }, []);
  return <div style={{ display: "grid", gap: 24 }}>
    <section className="panel" style={{ padding: 20 }}>
      <div className="panel-head"><h2>Filtres des rapports</h2><span>L’année scolaire filtre les inscriptions, évaluations, présences et données de facturation. Les dépenses restent filtrées par dates.</span></div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <label style={{ display: "grid", gap: 6 }}>Année scolaire
          <select value={academicYearId} onChange={event => setAcademicYearId(event.target.value)}>
            <option value="">Toutes les années</option>
            {academicYears.map(year => <option key={year.id} value={year.id}>{year.name} ({formatDate(year.startsOn)} – {formatDate(year.endsOn)})</option>)}
          </select>
        </label>
        <label style={{ display: "grid", gap: 6 }}>Du<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
        <label style={{ display: "grid", gap: 6 }}>Au<input type="date" value={to} onChange={event => setTo(event.target.value)} /></label>
        <button className="primary-button" type="button" onClick={() => void load()} disabled={loading}>{loading ? "Chargement…" : "Actualiser les rapports"}</button>
      </div>
      {yearsError ? <p role="alert" style={{ color: "#b42318", marginTop: 12 }}>{yearsError}</p> : null}
      {error ? <p role="alert" style={{ color: "#b42318", marginTop: 12 }}>{error}</p> : null}
    </section>
    {report ? <>
      <div className="section-heading"><h2>Indicateurs académiques</h2><span>Inscriptions, classes et évaluations publiées</span></div>
      <section className="panel" style={{ padding: 20 }}><h3>Inscriptions par statut</h3><Table rows={report.academic.enrollments} empty="Aucune inscription enregistrée." /></section>
      <section className="panel" style={{ padding: 20 }}><h3>Effectifs par classe</h3><Table rows={report.academic.classes} empty="Aucune classe enregistrée." /></section>
      <section className="panel" style={{ padding: 20 }}><h3>Évaluations publiées</h3><Table rows={report.academic.publishedAssessments} empty="Aucune évaluation publiée." /></section>
      <div className="section-heading"><h2>Indicateurs financiers</h2><span>Montants regroupés par devise</span></div>
      <section className="panel" style={{ padding: 20 }}><h3>Encaissements confirmés</h3><Table rows={report.financial.payments} empty="Aucun paiement encaissé sur cette période." /></section>
      <section className="panel" style={{ padding: 20 }}><h3>Dépenses par catégorie</h3><Table rows={report.financial.expenses} empty="Aucune dépense enregistrée." /></section>
      <section className="panel" style={{ padding: 20 }}><h3>Créances restantes (situation actuelle)</h3><Table rows={report.financial.receivables} empty="Aucune créance en attente." /></section>
      <div className="section-heading"><h2>Indicateurs administratifs</h2><span>Effectifs et fréquentation</span></div>
      <section className="panel" style={{ padding: 20 }}><h3>Élèves par statut</h3><Table rows={report.administrative.students} empty="Aucun élève enregistré." /></section>
      <section className="panel" style={{ padding: 20 }}><h3>Personnel par statut</h3><Table rows={report.administrative.staff} empty="Aucun membre du personnel enregistré." /></section>
      <section className="panel" style={{ padding: 20 }}><h3>Présences par statut</h3><Table rows={report.administrative.attendance} empty="Aucune présence enregistrée sur cette période." /></section>
      <p className="subtitle">Rapport généré le {new Date(report.generatedAt).toLocaleString("fr-HT")}. Les montants sont exprimés séparément pour chaque devise.</p>
    </> : null}
  </div>;
}

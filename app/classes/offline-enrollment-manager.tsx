"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  createScopedPwaSyncClient,
  readRememberedSyncScope,
  type LocalAcademicYear,
  type LocalEnrollment,
  type LocalSchoolClass,
  type LocalStudent,
  type PwaSyncClient,
} from "@/src/sync/client";

function syncLabel(state: LocalEnrollment["syncState"]): string {
  if (state === "PENDING") return "En attente du serveur";
  if (state === "CONFLICT") return "Conflit à résoudre";
  return "Synchronisée";
}

export function OfflineEnrollmentManager() {
  const [client, setClient] = useState<PwaSyncClient | null>(null);
  const [students, setStudents] = useState<LocalStudent[]>([]);
  const [classes, setClasses] = useState<LocalSchoolClass[]>([]);
  const [years, setYears] = useState<LocalAcademicYear[]>([]);
  const [enrollments, setEnrollments] = useState<LocalEnrollment[]>([]);
  const [studentId, setStudentId] = useState("");
  const [classId, setClassId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isOnline, setIsOnline] = useState(true);

  const refresh = useCallback(async (syncClient: PwaSyncClient) => {
    if (!await syncClient.isInitialized()) throw new Error("La première synchronisation doit être terminée en ligne.");
    if (!await syncClient.isEnrollmentReady()) throw new Error("La copie locale des inscriptions n'est pas prête. Vérifiez les permissions et terminez une synchronisation en ligne.");
    const [localStudents, localCatalog, localYears, localEnrollments] = await Promise.all([
      syncClient.localStudents(),
      syncClient.localSchoolCatalog(),
      syncClient.localAcademicYears(),
      syncClient.localEnrollments(),
    ]);
    const localClasses = localCatalog.classes;
    setStudents(localStudents.filter(student => student.status === "ACTIVE"));
    setClasses(localClasses);
    setYears(localYears);
    setEnrollments(localEnrollments);
    const activeYearIds = new Set(localYears.filter(year => year.status === "ACTIVE").map(year => year.id));
    setClassId(current => localClasses.some(row => row.id === current && activeYearIds.has(row.academicYearId))
      ? current : localClasses.find(row => activeYearIds.has(row.academicYearId))?.id ?? "");
  }, []);

  useEffect(() => {
    let disposed = false;
    let activeClient: PwaSyncClient | null = null;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const scope = readRememberedSyncScope(window.localStorage);
        if (!scope) throw new Error("Connectez-vous une première fois en ligne pour préparer la copie locale chiffrée.");
        const syncClient = createScopedPwaSyncClient(scope.organizationId, scope.membershipId);
        activeClient = syncClient;
        if (!await syncClient.isEnrollmentReady()) {
          throw new Error("La synchronisation initiale des inscriptions n'est pas terminée ou votre rôle ne permet pas leur consultation.");
        }
        await refresh(syncClient);
        if (!disposed) setClient(syncClient);
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : "Copie locale indisponible.");
      } finally {
        if (!disposed) setLoading(false);
      }
    };
    const updateNetwork = () => setIsOnline(navigator.onLine);
    const onSyncSettled = () => {
      if (activeClient) void refresh(activeClient).then(() => { if (!disposed) setClient(activeClient); }).catch(cause => {
        if (!disposed) setError(cause instanceof Error ? cause.message : "Actualisation locale impossible.");
      });
      else void load();
    };
    updateNetwork();
    void load();
    window.addEventListener("online", updateNetwork);
    window.addEventListener("offline", updateNetwork);
    window.addEventListener("klarysmart:sync-settled", onSyncSettled);
    return () => {
      disposed = true;
      window.removeEventListener("online", updateNetwork);
      window.removeEventListener("offline", updateNetwork);
      window.removeEventListener("klarysmart:sync-settled", onSyncSettled);
    };
  }, [refresh]);

  const activeYears = useMemo(() => years.filter(year => year.status === "ACTIVE"), [years]);
  const assignableClasses = useMemo(() => classes.filter(row => activeYears.some(year => year.id === row.academicYearId)), [classes, activeYears]);
  const studentById = useMemo(() => new Map(students.map(student => [student.id, student])), [students]);
  const classById = useMemo(() => new Map(classes.map(row => [row.id, row])), [classes]);
  const yearById = useMemo(() => new Map(years.map(year => [year.id, year])), [years]);
  const orderedEnrollments = useMemo(() => [...enrollments].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)
  ), [enrollments]);

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !studentId || !classId) return;
    setSaving(true); setError(""); setNotice("");
    try {
      await client.enqueueEnrollmentCreate(studentId, classId);
      setNotice("Affectation ajoutée à la file locale. Elle reste provisoire jusqu'à sa validation par le serveur.");
      await refresh(client);
      setStudentId("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de mettre l'affectation en attente.");
    } finally { setSaving(false); }
  }

  async function resolveConflict(enrollmentId:string) {
    if(!client||!isOnline)return;
    setSaving(true);setError("");setNotice("");
    try {
      await client.resolveEnrollmentConflict(enrollmentId);
      setNotice("Copie locale rechargée depuis le serveur; les opérations rejetées ont été écartées.");
      await refresh(client);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de recharger l'inscription depuis le serveur.");
    } finally { setSaving(false); }
  }

  async function withdraw(enrollmentId: string) {
    if (!client) return;
    setSaving(true); setError(""); setNotice("");
    try {
      await client.enqueueEnrollmentWithdrawal(enrollmentId);
      setNotice("Retrait mis en attente localement. Le serveur doit encore le valider.");
      await refresh(client);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de mettre le retrait en attente.");
    } finally { setSaving(false); }
  }

  return <section className="offline-enrollment-workspace">
    <div className="panel-head"><h2>Classes & affectations</h2><span>{isOnline ? "Connexion disponible" : "Mode hors ligne"}</span></div>
    <p className="campus-message">Les affectations et retraits sont enregistrés dans la file locale chiffrée. Ils restent provisoires jusqu'à leur acceptation par le serveur. La capacité, les doublons et les permissions sont revérifiés côté serveur.</p>
    {error ? <p className="campus-message error" role="alert">{error}</p> : null}
    {notice ? <p className="campus-message success" role="status">{notice}</p> : null}
    {loading ? <p className="campus-empty">Chargement de la copie locale…</p> : null}
    {!loading && client ? <>
      <form className="class-assign" onSubmit={assign}>
        <label>Élève
          <select required value={studentId} onChange={event => setStudentId(event.target.value)}>
            <option value="">Choisir un élève</option>
            {students.map(student => <option key={student.id} value={student.id}>{student.studentCode} — {student.firstName} {student.lastName}</option>)}
          </select>
        </label>
        <label>Classe de l'année active
          <select required value={classId} onChange={event => setClassId(event.target.value)}>
            <option value="">Choisir une classe</option>
            {assignableClasses.map(row => {
              const year = yearById.get(row.academicYearId);
              return <option key={row.id} value={row.id}>{row.educationStage} · {row.gradeLevel} — {row.name} ({year?.name ?? "Année inconnue"})</option>;
            })}
          </select>
        </label>
        <button className="primary-button" disabled={saving || !studentId || !classId}>Mettre l'affectation en attente</button>
      </form>
      <div className="class-table-wrap">
        <table className="class-table">
          <thead><tr><th>Élève</th><th>Classe</th><th>Année</th><th>Statut</th><th>Synchronisation</th><th></th></tr></thead>
          <tbody>
            {orderedEnrollments.map(enrollment => {
              const student = studentById.get(enrollment.studentId);
              const schoolClass = classById.get(enrollment.schoolClassId);
              const year = yearById.get(enrollment.academicYearId);
              return <tr key={enrollment.id}>
                <td>{student ? `${student.studentCode} — ${student.firstName} ${student.lastName}` : "Élève non disponible localement"}</td>
                <td>{schoolClass?.name ?? "Classe non disponible"}</td>
                <td>{year?.name ?? "Année inconnue"}</td>
                <td>{enrollment.status === "ACTIVE" ? "Active" : "Retirée"}</td>
                <td>{syncLabel(enrollment.syncState)}</td>
                <td>{enrollment.syncState === "CONFLICT"
                  ? <button type="button" className="text-button" disabled={saving || !isOnline} onClick={() => void resolveConflict(enrollment.id)}>Recharger depuis le serveur</button>
                  : enrollment.status === "ACTIVE"
                    ? <button type="button" className="text-button" disabled={saving} onClick={() => void withdraw(enrollment.id)}>Mettre le retrait en attente</button>
                    : "—"}</td>
              </tr>;
            })}
          </tbody>
        </table>
        {orderedEnrollments.length === 0 ? <p className="campus-empty">Aucune affectation dans la copie locale.</p> : null}
      </div>
    </> : null}
  </section>;
}

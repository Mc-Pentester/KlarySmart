"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createScopedPwaSyncClient, readRememberedSyncScope, type PwaSyncClient } from "@/src/sync/client";

type Status = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";
type SchoolClass = { id: string; name: string; code: string; gradeLevel: string; academicYearName: string };
type AttendanceRow = { enrollmentId: string; studentCode: string; firstName: string; lastName: string; attendanceId: string | null; status: Status | null; reason: string | null };
type Summary = { total: number; present: number; absent: number; late: number; excused: number; unmarked: number };
type DraftRow = { enrollmentId: string; status: Status | ""; reason: string };
const labels: Record<Status, string> = { PRESENT: "Présent", ABSENT: "Absent", LATE: "En retard", EXCUSED: "Absence justifiée" };
function localDate() { const d = new Date(); return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-"); }
async function api(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers }, cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Une erreur est survenue.");
  return payload;
}
export function AttendanceManager() {
  const [classes,setClasses] = useState<SchoolClass[]>([]);
  const [classId,setClassId] = useState("");
  const [date,setDate] = useState("");
  const [rows,setRows] = useState<AttendanceRow[]>([]);
  const [draft,setDraft] = useState<DraftRow[]>([]);
  const [summary,setSummary] = useState<Summary>({total:0,present:0,absent:0,late:0,excused:0,unmarked:0});
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [isOnline,setIsOnline] = useState(true);
  const [hasSheet,setHasSheet] = useState(false);
  const [history,setHistory] = useState<AttendanceRow[]>([]);
  const [historyDate,setHistoryDate] = useState("");
  const [syncClient,setSyncClient] = useState<PwaSyncClient|null>(null);
  const [sheetId,setSheetId] = useState<string|null>(null);
  const [sheetConflict,setSheetConflict] = useState(false);
  const [canRetryConflict,setCanRetryConflict] = useState(false);
  const [sheetPendingDelete,setSheetPendingDelete] = useState(false);

  const loadClasses = useCallback(async () => {
    let list:SchoolClass[]=[];
    if(syncClient&&await syncClient.isInitialized()) {
      const [catalog,years]=await Promise.all([syncClient.localSchoolCatalog(),syncClient.localAcademicYears()]);
      const yearNames=new Map(years.map(year=>[year.id,year.name]));
      list=catalog.classes.map(row=>({id:row.id,name:row.name,code:row.code,gradeLevel:row.gradeLevel,academicYearName:yearNames.get(row.academicYearId)??""}));
    } else if(isOnline) {
      const data=await api("/api/school/classes?limit=1000");
      list=(data.classes||[]) as SchoolClass[];
    } else throw new Error("Le catalogue des classes n’est pas encore disponible hors ligne.");
    setClasses(list);
    if(!classId&&list[0])setClassId(list[0].id);
  },[classId,isOnline,syncClient]);

  const loadSheet = useCallback(async () => {
    if(!classId||!date){setRows([]);setDraft([]);setLoading(false);return;}
    setLoading(true);setError("");setNotice("");
    try {
      if(syncClient&&await syncClient.isAttendanceReady()) {
        const [catalog,enrollments,students,sheets]=await Promise.all([syncClient.localSchoolCatalog(),syncClient.localEnrollments(),syncClient.localStudents(),syncClient.localAttendanceSheets()]);
        const studentMap=new Map(students.map(row=>[row.id,row]));
        const sheet=sheets.find(row=>row.schoolClassId===classId&&row.attendanceDate===date);
        const pendingDelete=sheet?.syncState==="PENDING_DELETE";
        const visibleSheet=pendingDelete?null:sheet;
        const recordMap=new Map((visibleSheet?.records??[]).map(row=>[row.enrollmentId,row]));
        const selectedEnrollments=pendingDelete?[]:enrollments.filter(row=>row.schoolClassId===classId&&row.status==="ACTIVE");
        const list:AttendanceRow[]=selectedEnrollments.flatMap(enrollment=>{
          const student=studentMap.get(enrollment.studentId);if(!student)return[];
          const record=recordMap.get(enrollment.id);
          return [{enrollmentId:enrollment.id,studentCode:student.studentCode,firstName:student.firstName,lastName:student.lastName,
            attendanceId:sheet?.id??null,status:record?.status??null,reason:record?.reason??null}];
        }).sort((a,b)=>a.lastName.localeCompare(b.lastName)||a.firstName.localeCompare(b.firstName));
        setRows(list);setSheetId(sheet?.id??null);setHasSheet(!!visibleSheet);setSheetConflict(sheet?.syncState==="CONFLICT");setSheetPendingDelete(pendingDelete);setCanRetryConflict(sheet?await syncClient.canRetryAttendanceConflict(sheet.id):false);
        setSummary({total:list.length,present:list.filter(r=>r.status==="PRESENT").length,absent:list.filter(r=>r.status==="ABSENT").length,
          late:list.filter(r=>r.status==="LATE").length,excused:list.filter(r=>r.status==="EXCUSED").length,unmarked:list.filter(r=>!r.status).length});
        setDraft(list.map(row=>({enrollmentId:row.enrollmentId,status:row.status||"",reason:row.reason||""})));
      } else if(isOnline) {
        const data=await api(`/api/school/attendance?classId=${encodeURIComponent(classId)}&date=${encodeURIComponent(date)}`);
        const list=(data.records||[]) as AttendanceRow[];setRows(list);setSummary(data.summary);
        setHasSheet(list.some(row=>!!row.attendanceId));setSheetId(null);setSheetConflict(false);setSheetPendingDelete(false);setCanRetryConflict(false);
        setDraft(list.map(row=>({enrollmentId:row.enrollmentId,status:row.status||"",reason:row.reason||""})));
      } else throw new Error("La feuille de présence n’a pas encore été synchronisée sur cet appareil.");
    } catch(e){setError(e instanceof Error?e.message:"Impossible de charger la feuille.");}
    finally{setLoading(false);}
  },[classId,date,isOnline,syncClient]);

  useEffect(() => { const today=localDate(); setDate(current=>current||today); setHistoryDate(current=>current||today); const update=()=>setIsOnline(navigator.onLine); update(); window.addEventListener("online",update); window.addEventListener("offline",update); return ()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update);}; }, []);
  useEffect(()=>{let disposed=false;const initialize=async()=>{
    try{
      let scope:ReturnType<typeof readRememberedSyncScope>=null;
      try{scope=readRememberedSyncScope(window.localStorage);}catch{/* The online session can still establish the scope. */}
      if(navigator.onLine){
        try{const session=await api("/api/auth/session");const organizationId=session.principal?.organizationId;const membershipId=session.principal?.membershipId;
          if(typeof organizationId==="string"&&typeof membershipId==="string")scope={organizationId,membershipId};}catch{/* use the remembered tenant scope while the server is unavailable */}
      }
      if(!scope||disposed)return;
      const client=createScopedPwaSyncClient(scope.organizationId,scope.membershipId);
      if(disposed)return;
      setSyncClient(client);
      if(navigator.onLine&&navigator.locks){
        const lockName="klarysmart-sync:"+scope.organizationId.toLowerCase()+":"+scope.membershipId.toLowerCase();
        try{await navigator.locks.request(lockName,{mode:"exclusive"},()=>client.syncOnce());}
        catch{/* Keep the encrypted local snapshot available when the server is unreachable. */}
      }
    }catch(e){if(!disposed&&navigator.onLine)setError(e instanceof Error?e.message:"Initialisation hors ligne impossible.");}
  };void initialize();return()=>{disposed=true;};},[]);

  useEffect(() => { void loadClasses().catch(e=>setError(e instanceof Error?e.message:"Chargement impossible.")); }, [loadClasses]);
  useEffect(() => { void loadSheet(); }, [loadSheet]);

  const stats = useMemo(() => summary, [summary]);
  const updateDraft = (id:string, patch:Partial<DraftRow>) => setDraft(current=>current.map(row=>row.enrollmentId===id?{...row,...patch}:row));
  const markAll = (status:Status) => setDraft(current=>current.map(row=>({...row,status})));

  async function deleteSheet() {
    if (!syncClient || !sheetId || !hasSheet) return;
    if (!window.confirm("Supprimer cette feuille de présence ? La suppression sera synchronisée avec les autres appareils.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await syncClient.enqueueAttendanceSheetDelete(sheetId);
      setNotice("Suppression enregistrée dans la file de synchronisation.");
      await loadSheet();
    } catch(e) {
      setError(e instanceof Error ? e.message : "Impossible de supprimer la feuille.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!classId || !draft.length) return;
    if (draft.some(row=>!row.status)) { setError("Choisissez un statut pour chaque élève avant d'enregistrer."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const records=draft.map(row=>({enrollmentId:row.enrollmentId,status:row.status as Status,reason:row.reason.trim()||null}));
      if(syncClient&&await syncClient.isAttendanceReady()){
        await syncClient.enqueueAttendanceSheet({id:sheetId??undefined,schoolClassId:classId,attendanceDate:date,records,operationKind:hasSheet?"UPDATE":"CREATE"});
        setNotice("Feuille enregistrée sur cet appareil. La synchronisation sera reprise automatiquement.");
        window.dispatchEvent(new Event("klarysmart:sync"));
      } else {
        if(!isOnline)throw new Error("La synchronisation initiale des présences est nécessaire avant la saisie hors ligne.");
        const payload={classId,date,records:draft.map(row=>({enrollmentId:row.enrollmentId,status:row.status,reason:row.reason.trim()||undefined}))};
        const result=await api("/api/school/attendance",{method:hasSheet?"PATCH":"POST",body:JSON.stringify(payload)});
        setNotice(hasSheet?`Correction enregistrée pour ${result.saved} élève(s).`:`Présences enregistrées pour ${result.saved} élève(s).`);
      }
      await loadSheet();
    } catch(e) { setError(e instanceof Error?e.message:"Enregistrement impossible."); }
    finally { setBusy(false); }
  }
  async function loadHistory() {
    if(!classId||!historyDate)return;
    try {
      if(syncClient&&await syncClient.isAttendanceReady()) {
        const [enrollments,students,sheets]=await Promise.all([syncClient.localEnrollments(),syncClient.localStudents(),syncClient.localAttendanceSheets()]);
        const sheet=sheets.find(row=>row.schoolClassId===classId&&row.attendanceDate===historyDate);
        const studentMap=new Map(students.map(row=>[row.id,row]));
        const recordMap=new Map((sheet?.records??[]).map(row=>[row.enrollmentId,row]));
        const selectedEnrollments=sheet?sheet.records.map(record=>enrollments.find(row=>row.id===record.enrollmentId)).filter((row):row is typeof enrollments[number]=>!!row):
          enrollments.filter(row=>row.schoolClassId===classId&&row.status==="ACTIVE");
        const rows:AttendanceRow[]=selectedEnrollments.flatMap(enrollment=>{
          const student=studentMap.get(enrollment.studentId);if(!student)return[];
          const record=recordMap.get(enrollment.id);
          return [{enrollmentId:enrollment.id,studentCode:student.studentCode,firstName:student.firstName,lastName:student.lastName,
            attendanceId:sheet?.id??null,status:record?.status??null,reason:record?.reason??null}];
        });
        setHistory(rows);
      } else if(isOnline) {
        const data=await api(`/api/school/attendance?classId=${encodeURIComponent(classId)}&date=${encodeURIComponent(historyDate)}`);
        setHistory(data.records as AttendanceRow[]);
      } else throw new Error("L’historique demandé n’est pas disponible hors ligne.");
    } catch(e){setError(e instanceof Error?e.message:"Historique indisponible.");}
  }
  useEffect(()=>{const refresh=()=>{void loadSheet();void loadHistory();};window.addEventListener("klarysmart:sync-settled",refresh);return()=>window.removeEventListener("klarysmart:sync-settled",refresh);},[loadSheet,classId,historyDate,syncClient]);
  async function resolveConflict(choice:"SERVER"|"LOCAL"="SERVER") {
    if(!syncClient||!sheetId)return;
    setBusy(true);setError("");setNotice("");
    try{
      await syncClient.resolveAttendanceConflict(sheetId,choice);
      if(choice==="LOCAL")window.dispatchEvent(new Event("klarysmart:sync"));
      await loadSheet();
      setNotice(choice==="LOCAL"?"Votre correction locale a été remise en attente de synchronisation.":"La version serveur a été rechargée.");
    }
    catch(e){setError(e instanceof Error?e.message:"Impossible de résoudre le conflit.");}
    finally{setBusy(false);}
  }
  function exportCsv() {
    const header=["Code d’identification","Nom","Prénom","Statut","Motif"];
    const lines=[header,...rows.map(row=>[row.studentCode,row.lastName,row.firstName,row.status?labels[row.status]:"Non renseigné",row.reason||""])]
      .map(values=>values.map(value=>'"'+String(value).replace(/"/g,'""')+'"').join(";")).join("\r\n");
    const blob=new Blob(["\uFEFF"+lines],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download=`presences-${date}-${classId}.csv`;link.click();URL.revokeObjectURL(url);
  }

  return <div className="attendance-workspace">
    <section className="panel attendance-filters">
      <label>Classe<select value={classId} onChange={e=>setClassId(e.target.value)}><option value="">Sélectionner une classe</option>{classes.map(item=><option key={item.id} value={item.id}>{item.gradeLevel} · {item.name} ({item.academicYearName})</option>)}</select></label>
      <label>Date de présence<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
      <span className={isOnline?"attendance-network":"attendance-network offline"}>{isOnline?"Serveur accessible":"Réseau indisponible"}</span>
    </section>
    {error?<p className="campus-message error" role="alert">{error}</p>:null}
    {notice?<p className="campus-message success" role="status">{notice}</p>:null}
    {sheetPendingDelete?<p className="campus-message" role="status">Suppression en attente de synchronisation. Cette feuille reste protégée jusqu’à confirmation du serveur.</p>:null}
    {sheetConflict?<p className="campus-message error" role="alert">Cette feuille a été modifiée sur un autre appareil. Choisissez la version à conserver avant de poursuivre.</p>:null}
    {sheetConflict?<div className="attendance-actions"><button type="button" className="attendance-light-button" onClick={()=>void resolveConflict("SERVER")} disabled={busy||!isOnline}>Conserver la version serveur</button>{canRetryConflict?<button type="button" className="attendance-light-button" onClick={()=>void resolveConflict("LOCAL")} disabled={busy||!isOnline}>Réessayer mon opération locale</button>:null}</div>:null}
    <section className="attendance-summary">
      <article><strong>{stats.total}</strong><span>Inscrits</span></article>
      <article><strong>{stats.present}</strong><span>Présents</span></article>
      <article><strong>{stats.absent}</strong><span>Absents</span></article>
      <article><strong>{stats.late}</strong><span>En retard</span></article>
      <article><strong>{stats.excused}</strong><span>Justifiés</span></article>
      <article><strong>{stats.unmarked}</strong><span>À renseigner</span></article>
    </section>
    <section className="panel">
      <div className="panel-head attendance-head"><div><h3>Appel de la classe</h3><p>Chaque élève doit recevoir un statut avant l'enregistrement.</p></div><div className="attendance-actions"><button type="button" className="attendance-light-button" onClick={()=>markAll("PRESENT")} disabled={!draft.length||busy}>Tous présents</button><button type="button" className="attendance-light-button" onClick={exportCsv} disabled={!rows.length}>Exporter CSV</button></div></div>
      {loading?<p className="campus-empty">Chargement de la feuille…</p>:!classId?<p className="campus-empty">Sélectionnez une classe pour commencer.</p>:rows.length===0?<p className="campus-empty">Aucun élève inscrit activement dans cette classe.</p>:
      <div className="attendance-table-wrap"><table className="attendance-table"><thead><tr><th>Élève</th><th>Statut</th><th>Motif / précision</th></tr></thead><tbody>{rows.map(row=>{const current=draft.find(item=>item.enrollmentId===row.enrollmentId);return <tr key={row.enrollmentId}><td><strong>{row.lastName} {row.firstName}</strong><small>{row.studentCode}</small></td><td><select aria-label={`Statut de ${row.firstName} ${row.lastName}`} value={current?.status||""} onChange={e=>updateDraft(row.enrollmentId,{status:e.target.value as Status|"",reason:e.target.value==="ABSENT"||e.target.value==="EXCUSED"?current?.reason||"":""})}><option value="">À renseigner</option>{(Object.keys(labels) as Status[]).map(status=><option key={status} value={status}>{labels[status]}</option>)}</select></td><td><input aria-label={`Motif pour ${row.firstName} ${row.lastName}`} maxLength={500} value={current?.reason||""} onChange={e=>updateDraft(row.enrollmentId,{reason:e.target.value})} placeholder="Facultatif"/></td></tr>})}</tbody></table></div>}
      <div className="attendance-footer"><span>{hasSheet?"Feuille déjà enregistrée · toute modification sera tracée.":"Nouvelle feuille · enregistrement initial."}</span><div className="attendance-actions">{hasSheet&&syncClient?<button type="button" className="attendance-light-button" onClick={()=>void deleteSheet()} disabled={busy||loading||sheetConflict}>Supprimer la feuille</button>:null}<button type="button" className="primary-button" onClick={()=>void save()} disabled={busy||loading||!draft.length||sheetConflict||sheetPendingDelete||(!isOnline&&!syncClient)}>{busy?"Enregistrement…":hasSheet?"Enregistrer les corrections":"Enregistrer les présences"}</button></div></div>
    </section>
    <section className="panel"><div className="panel-head"><div><h3>Consulter l'historique</h3><p>Revoir les statuts d'une classe à une date donnée.</p></div></div><div className="attendance-history-controls"><label>Date<input type="date" value={historyDate} onChange={e=>setHistoryDate(e.target.value)}/></label><button type="button" className="attendance-light-button" onClick={()=>void loadHistory()} disabled={!classId}>Afficher</button></div>{history.length?<div className="attendance-history-list">{history.map(row=><div key={row.enrollmentId}><span><strong>{row.lastName} {row.firstName}</strong><small>{row.studentCode}</small></span><b>{row.status?labels[row.status]:"Non renseigné"}</b></div>)}</div>:<p className="campus-empty">Choisissez une date puis affichez l'historique.</p>}</section>
  </div>;
}

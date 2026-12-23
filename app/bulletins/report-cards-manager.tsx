"use client";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {createScopedPwaSyncClient,readRememberedSyncScope,rememberSyncScope,type PwaSyncClient,type LocalReportCard} from "@/src/sync/client";
type Year={id:string;name:string;status:string};type Class={id:string;name:string;code:string;academicYearId:string;academicYearName:string;enrolledCount?:number};
type Student={enrollmentId:string;studentId:string;studentCode:string;firstName:string;lastName:string;subjects:Array<{subjectId:string;subjectName:string;averageOn20:number;coefficient:number;assessmentCount:number;comments:Array<{comment:string}>}>;overallAverageOn20:string|null;assessmentsCount:number;absenceCount:number};
type Card={id:string;period:string;status:string;issuedAt:string;academicYearId?:string;snapshot:{student:{firstName:string;lastName:string;studentCode?:string;admissionNumber?:string};schoolClass:{name:string;code:string;yearName:string;organizationName:string};overallAverageOn20:string|null;subjects:Array<{subjectName:string;averageOn20:number;coefficient:number;comments:Array<{comment:string}>}>;generalComment:string|null;absenceCount:number}};
async function api(url:string,init?:RequestInit){const r=await fetch(url,{...init,headers:{...(init?.body?{"Content-Type":"application/json"}:{}),...init?.headers},cache:"no-store"});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Une erreur est survenue.");return d;}
export function ReportCardsManager(){
 const [years,setYears]=useState<Year[]>([]),[classes,setClasses]=useState<Class[]>([]),[yearId,setYearId]=useState(""),[classId,setClassId]=useState(""),[period,setPeriod]=useState("Trimestre 1"),[comment,setComment]=useState("");
 const [students,setStudents]=useState<Student[]>([]),[cards,setCards]=useState<Card[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[selected,setSelected]=useState<Card|null>(null),[online,setOnline]=useState(true);
 const syncClient=useRef<PwaSyncClient|null>(null);
 const getSyncClient=useCallback(async():Promise<PwaSyncClient>=>{
  if(syncClient.current)return syncClient.current;
  let scope=readRememberedSyncScope(window.localStorage);
  if(navigator.onLine){
   try{
    const response=await fetch("/api/auth/session",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
    if(response.status===401)throw new Error("Connexion requise pour accéder aux bulletins.");
    if(response.ok){
     const session=await response.json() as {principal?:{organizationId?:string;membershipId?:string}};
     const organizationId=session.principal?.organizationId,membershipId=session.principal?.membershipId;
     if(!organizationId||!membershipId)throw new Error("Identité de synchronisation indisponible.");
     scope={organizationId,membershipId};rememberSyncScope(window.localStorage,organizationId,membershipId);
    }else if(!scope)throw new Error("Une première connexion au serveur est nécessaire pour initialiser les bulletins.");
   }catch(error){if(!scope||!(error instanceof TypeError))throw error;}
  }
  if(!scope)throw new Error("Une première connexion au serveur est nécessaire pour initialiser la consultation hors ligne.");
  syncClient.current=createScopedPwaSyncClient(scope.organizationId,scope.membershipId);
  return syncClient.current;
 },[]);
 const localCards=useCallback(async()=>{
  const client=await getSyncClient();
  if(!await client.isReportCardsReady())throw new Error("Les bulletins ne sont pas encore synchronisés sur cet appareil.");
  const rows=await client.localReportCards();
  return rows.map((row:LocalReportCard)=>({id:row.reportCard.id,period:row.reportCard.period,status:row.reportCard.status,issuedAt:row.reportCard.issuedAt,academicYearId:row.reportCard.academicYearId,snapshot:row.reportCard.snapshot as Card["snapshot"]}));
 },[getSyncClient]);
 useEffect(()=>{
  const loadBase=async()=>{
   try{
    if(navigator.onLine){const [y,c]=await Promise.all([api("/api/school/academic-years"),api("/api/school/classes?limit=1000")]);setYears(y.academicYears||[]);setClasses(c.classes||[]);return;}
    const client=await getSyncClient();const [y,catalog]=await Promise.all([client.localAcademicYears(),client.localSchoolCatalog()]);
    setYears(y);setClasses(catalog.classes.map(x=>({...x,academicYearName:y.find(v=>v.id===x.academicYearId)?.name??""})));
   }catch(e){setError(e instanceof Error?e.message:"Chargement impossible.");}
  };
  setOnline(navigator.onLine);
  const onlineChanged=()=>{setOnline(navigator.onLine);if(navigator.onLine)void loadBase();};
  window.addEventListener("online",onlineChanged);window.addEventListener("offline",onlineChanged);void loadBase();
  return()=>{window.removeEventListener("online",onlineChanged);window.removeEventListener("offline",onlineChanged);};
 },[getSyncClient]);
 const filtered=useMemo(()=>classes.filter(x=>x.academicYearId===yearId),[classes,yearId]);
 async function load(){setBusy(true);setError("");setNotice("");try{
  if(!navigator.onLine){setStudents([]);const local=await localCards();setCards(local.filter(card=>card.period===period&&card.academicYearId===yearId&&((card.snapshot.schoolClass as {id?:string}|undefined)?.id===classId)));setNotice("Consultation hors ligne : bulletins émis uniquement. L’émission et la prévisualisation nécessitent une connexion.");return;}
  const q=new URLSearchParams({classId,academicYearId:yearId,period});const d=await api("/api/school/report-cards?"+q);setStudents(d.students||[]);const h=await api("/api/school/report-cards?history=1&"+q);setCards(h.reportCards||[]);
 }catch(e){if(e instanceof TypeError){try{setStudents([]);const local=await localCards();setCards(local.filter(card=>card.period===period&&card.academicYearId===yearId&&((card.snapshot.schoolClass as {id?:string}|undefined)?.id===classId)));setNotice("Serveur inaccessible : affichage des bulletins déjà synchronisés.");}catch(localError){setError(localError instanceof Error?localError.message:"Chargement hors ligne impossible.");}}else setError(e instanceof Error?e.message:"Chargement impossible.");}finally{setBusy(false);}}
 async function issue(){if(!navigator.onLine){setError("L’émission des bulletins est réservée au mode en ligne.");return;}if(!window.confirm("Émettre définitivement les bulletins des élèves disposant de notes publiées pour cette période ? Les bulletins émis ne pourront pas être modifiés ni supprimés."))return;setBusy(true);setError("");setNotice("");try{const d=await api("/api/school/report-cards",{method:"POST",body:JSON.stringify({classId,academicYearId:yearId,period,comment})});await load();setNotice(d.issued+" bulletin(s) émis.");}catch(e){setError(e instanceof Error?e.message:"Émission impossible.");}finally{setBusy(false);}}
 return <main className="page-shell"><header className="page-heading"><div><span className="eyebrow">SCOLARITÉ</span><h1>Bulletins scolaires</h1><p>Prévisualisez les résultats publiés, émettez les bulletins officiels et consultez les instantanés synchronisés hors ligne.</p></div></header>
 <section className="panel" style={{padding:22,marginBottom:20}}><div className="panel-head"><div><h3>Paramètres du bulletin</h3><p>Seules les évaluations publiées sont prises en compte.</p></div></div><div className="report-filters">
 <label>Année scolaire<select value={yearId} onChange={e=>{setYearId(e.target.value);setClassId("");}}><option value="">Choisir</option>{years.map(y=><option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
 <label>Classe<select value={classId} onChange={e=>setClassId(e.target.value)}><option value="">Choisir</option>{filtered.map(x=><option key={x.id} value={x.id}>{x.name} · {x.code}</option>)}</select></label>
 <label>Période<input value={period} maxLength={40} onChange={e=>setPeriod(e.target.value)} placeholder="Trimestre 1"/></label>
 </div><label className="report-comment">Appréciation générale commune (facultative)<textarea maxLength={1000} rows={3} value={comment} onChange={e=>setComment(e.target.value)} placeholder="Appréciation générale à inscrire sur les bulletins émis."/></label>
 <div className="report-actions"><button className="primary-button" disabled={busy||!yearId||!classId||!period.trim()} onClick={()=>void load()}>{busy?"Chargement…":"Prévisualiser"}</button><button className="grades-light-button" disabled={!online||busy||!students.some(s=>s.assessmentsCount>0)} onClick={()=>void issue()}>Émettre les bulletins</button></div>
 {error?<p role="alert" className="form-error">{error}</p>:null}{notice?<p role="status" className="form-success">{notice}</p>:null}</section>
 {students.length>0?<section className="panel" style={{padding:22,marginBottom:20}}><div className="panel-head"><div><h3>Prévisualisation de classe</h3><p>{students.length} élèves · {students.filter(s=>s.assessmentsCount>0).length} éligibles à l’émission</p></div></div><div className="grades-table-wrap"><table className="grades-table"><thead><tr><th>Élève</th><th>Moyenne / 20</th><th>Matières notées</th><th>Absences (année)</th></tr></thead><tbody>{students.map(s=><tr key={s.enrollmentId}><td><strong>{s.lastName} {s.firstName}</strong><small>{s.studentCode}</small></td><td>{s.overallAverageOn20??"—"}</td><td>{s.subjects.length}</td><td>{s.absenceCount}</td></tr>)}</tbody></table></div></section>:null}
 {cards.length>0?<section className="panel" style={{padding:22}}><div className="panel-head"><div><h3>Bulletins émis</h3><p>Les instantanés émis restent inchangés même si les notes évoluent ensuite.</p></div></div><div className="grades-table-wrap"><table className="grades-table"><thead><tr><th>Élève</th><th>Moyenne / 20</th><th>Émis le</th><th>Action</th></tr></thead><tbody>{cards.map(card=><tr key={card.id}><td><strong>{card.snapshot.student.lastName} {card.snapshot.student.firstName}</strong><small>{(card.snapshot.student.studentCode??card.snapshot.student.admissionNumber??"")}</small></td><td>{card.snapshot.overallAverageOn20??"—"}</td><td>{new Date(card.issuedAt).toLocaleDateString("fr-FR")}</td><td><button className="grades-light-button" onClick={()=>setSelected(card)}>Consulter</button></td></tr>)}</tbody></table></div></section>:null}
 {selected?<div className="report-print-overlay"><section className="report-paper"><div className="report-paper-actions"><button className="grades-light-button" onClick={()=>setSelected(null)}>Fermer</button><button className="primary-button" onClick={()=>window.print()}>Imprimer / PDF</button></div><header><h1>{selected.snapshot.schoolClass.organizationName}</h1><p>KlarySmart</p><h2>BULLETIN SCOLAIRE</h2><p>{selected.period}</p></header><div className="report-student"><strong>{selected.snapshot.student.lastName} {selected.snapshot.student.firstName}</strong><span>Code d’identification : {(selected.snapshot.student.studentCode??selected.snapshot.student.admissionNumber??"")}</span><span>{selected.snapshot.schoolClass.name} · {selected.snapshot.schoolClass.yearName}</span></div><table className="grades-table"><thead><tr><th>Matière</th><th>Moyenne / 20</th><th>Coeff.</th><th>Appréciations</th></tr></thead><tbody>{selected.snapshot.subjects.map((s,i)=><tr key={i}><td>{s.subjectName}</td><td>{s.averageOn20}</td><td>{s.coefficient}</td><td>{s.comments?.map(x=>x.comment).filter(Boolean).join(" · ")||"—"}</td></tr>)}</tbody></table><div className="report-total"><strong>Moyenne générale : {selected.snapshot.overallAverageOn20??"—"} / 20</strong><span>Absences année scolaire : {selected.snapshot.absenceCount}</span></div><p className="report-general-comment">{selected.snapshot.generalComment||" "}</p><footer>Document émis le {new Date(selected.issuedAt).toLocaleDateString("fr-FR")} · KlarySmart</footer></section></div>:null}
 </main>;
}

"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { clearRememberedSyncScope, createScopedPwaSyncClient, readRememberedSyncScope, rememberSyncScope, type PwaSyncClient, type LocalStudent } from "@/src/sync/client";

type Campus={id:string;name:string;code:string};
type Student=LocalStudent & {campusName?:string|null};
type Guardian={id:string;firstName:string;lastName:string;phone:string|null;email:string|null;relationship:string;isPrimary:boolean;isLegalGuardian:boolean;hasCustody:boolean;canPickup:boolean;isEmergencyContact:boolean;emergencyPriority:number|null};
type ApiError={error?:string};
type AcademicYear={id:string;name:string;status:string};
type SchoolClass={id:string;name:string;code:string;gradeLevel:string;capacity:number|null;enrolledCount:number;academicYearId:string;academicYearName:string};
type Enrollment={id:string;studentId:string;schoolClassId:string;academicYearId:string;status:"ACTIVE"|"WITHDRAWN";enrolledAt:string;withdrawnAt:string|null;className:string;academicYearName:string};

export function StudentManager({offlineMode=false}:{offlineMode?:boolean}={}){
 const [students,setStudents]=useState<Student[]>([]);
 const [syncClient,setSyncClient]=useState<PwaSyncClient|null>(null);
 const [campuses,setCampuses]=useState<Campus[]>([]);
 const [guardians,setGuardians]=useState<Guardian[]>([]);
 const [academicYear,setAcademicYear]=useState<AcademicYear|null>(null);const [classOptions,setClassOptions]=useState<SchoolClass[]>([]);const [enrollmentHistory,setEnrollmentHistory]=useState<Enrollment[]>([]);const [classChoice,setClassChoice]=useState("");const [loadingEnrollments,setLoadingEnrollments]=useState(false);const [enrollmentSaving,setEnrollmentSaving]=useState(false);
 const [selected,setSelected]=useState<Student|null>(null);
 const [editFirst,setEditFirst]=useState("");const [editLast,setEditLast]=useState("");const [editDob,setEditDob]=useState("");const [editCampus,setEditCampus]=useState("");
 const [search,setSearch]=useState("");const [campusId,setCampusId]=useState("");const [status,setStatus]=useState("ACTIVE");
 const [page,setPage]=useState(1);const [total,setTotal]=useState(0);const limit=20;
 const [loading,setLoading]=useState(true);const [saving,setSaving]=useState(false);const [archiving,setArchiving]=useState(false);const [isOnline,setIsOnline]=useState(true);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 const [admissionNumber,setAdmissionNumber]=useState("");const [firstName,setFirstName]=useState("");const [lastName,setLastName]=useState("");const [dateOfBirth,setDateOfBirth]=useState("");const [newCampus,setNewCampus]=useState("");
 const [editingGuardian,setEditingGuardian]=useState<Guardian|null>(null);
 const [editLegal,setEditLegal]=useState(false);const [editCustody,setEditCustody]=useState(false);const [editPickup,setEditPickup]=useState(false);const [editEmergency,setEditEmergency]=useState(false);const [editEmergencyPriority,setEditEmergencyPriority]=useState("1");
 const [newLegal,setNewLegal]=useState(false);const [newCustody,setNewCustody]=useState(false);const [newPickup,setNewPickup]=useState(false);const [newEmergency,setNewEmergency]=useState(false);const [newEmergencyPriority,setNewEmergencyPriority]=useState("1");const [editGuardianFirst,setEditGuardianFirst]=useState("");const [editGuardianLast,setEditGuardianLast]=useState("");const [editGuardianRelationship,setEditGuardianRelationship]=useState("Parent");const [editGuardianPhone,setEditGuardianPhone]=useState("");const [editGuardianEmail,setEditGuardianEmail]=useState("");const [editGuardianPrimary,setEditGuardianPrimary]=useState(false);
 const [guardianFirst,setGuardianFirst]=useState("");const [guardianLast,setGuardianLast]=useState("");const [relationship,setRelationship]=useState("Parent");const [phone,setPhone]=useState("");const [email,setEmail]=useState("");const [primary,setPrimary]=useState(true);

 useEffect(()=>{const update=()=>setIsOnline(navigator.onLine);update();window.addEventListener("online",update);window.addEventListener("offline",update);return()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update);};},[]);
 useEffect(()=>{
  let disposed=false;
  let scopeGeneration=0;
  let syncSettledHandler:(()=>void)|undefined;
  const activateScope=async(organizationId:string,membershipId:string,generation:number)=>{
   const client=createScopedPwaSyncClient(organizationId,membershipId);
   if(disposed||generation!==scopeGeneration)return;
   const activateIfInitialized=async()=>{
    try{
     if(!disposed&&generation===scopeGeneration&&await client.isInitialized())setSyncClient(client);
    }catch(error){console.error("[KlarySmart sync] Vérification de l'initialisation locale impossible.",error);}
   };
   const onSyncSettled=()=>{void activateIfInitialized();};
   if(syncSettledHandler)window.removeEventListener("klarysmart:sync-settled",syncSettledHandler);
   syncSettledHandler=onSyncSettled;
   window.addEventListener("klarysmart:sync-settled",onSyncSettled);
   await activateIfInitialized();
   if(navigator.onLine){
    void fetch("/api/school/campuses",{credentials:"same-origin",cache:"no-store"})
     .then(r=>r.ok?r.json():{campuses:[]})
     .then(v=>{if(!disposed&&generation===scopeGeneration)setCampuses(v.campuses??[]);})
     .catch(()=>{if(!disposed&&generation===scopeGeneration)setCampuses([]);});
   }
  };
  const initialize=async()=>{
   const generation=++scopeGeneration;
   const remembered=readRememberedSyncScope(window.localStorage);
   // The offline shell is an explicit local-workspace route. Do not infer
   // backend reachability from navigator.onLine: Wi-Fi may be available while
   // the school server/API is not.
   if(offlineMode||!navigator.onLine){
    if(remembered)await activateScope(remembered.organizationId,remembered.membershipId,generation);
    return;
   }
   try{
    const response=await fetch("/api/auth/session",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
    if(response.status===401){
     clearRememberedSyncScope(window.localStorage);
     if(!disposed){setSyncClient(null);setStudents([]);setSelected(null);setGuardians([]);setCampuses([]);}
     return;
    }
    if(!response.ok)throw new Error("SESSION_CHECK_FAILED");
    const session=await response.json() as {principal?:{organizationId?:string;membershipId?:string}};
    const organizationId=session.principal?.organizationId;const membershipId=session.principal?.membershipId;
    if(typeof organizationId!=="string"||typeof membershipId!=="string")throw new Error("SESSION_IDENTITY_INVALID");
    rememberSyncScope(window.localStorage,organizationId,membershipId);
    if(!disposed){setStudents([]);setSelected(null);setGuardians([]);setCampuses([]);}
    await activateScope(organizationId,membershipId,generation);
   }catch(error){
    console.error("[KlarySmart sync] Session réseau indisponible ; tentative de reprise locale.",error);
    if(remembered)await activateScope(remembered.organizationId,remembered.membershipId,generation);
   }
  };
  void initialize();
  window.addEventListener("online",initialize);
  window.addEventListener("offline",initialize);
  const authChanged=()=>{if(!navigator.onLine){clearRememberedSyncScope(window.localStorage);setSyncClient(null);setStudents([]);setSelected(null);setGuardians([]);setCampuses([]);}else void initialize();};
  window.addEventListener("klarysmart:auth-changed",authChanged);
  return()=>{disposed=true;if(syncSettledHandler)window.removeEventListener("klarysmart:sync-settled",syncSettledHandler);window.removeEventListener("online",initialize);window.removeEventListener("offline",initialize);window.removeEventListener("klarysmart:auth-changed",authChanged);};
 },[offlineMode]);
 const load=useCallback(async()=>{
  setLoading(true);setError("");
  try{
   if(offlineMode||!navigator.onLine){
    if(!syncClient)throw new Error("Ouvrez le registre lorsque vous êtes connecté une première fois pour préparer la copie locale chiffrée.");
    if(!await syncClient.isInitialized())throw new Error("La première synchronisation doit être terminée en ligne avant le travail hors connexion.");
    const local=await syncClient.localStudents();
    const filtered=local.filter(s=>(status===""||s.status===status)&&(!campusId||s.campusId===campusId)&&
     (!search.trim()||[s.admissionNumber,s.firstName,s.lastName].some(v=>v.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))))
     .sort((a,b)=>a.lastName.localeCompare(b.lastName)||a.firstName.localeCompare(b.firstName));
    setTotal(filtered.length);setStudents(filtered.slice((page-1)*limit,page*limit));return;
   }
   const query=new URLSearchParams({page:String(page),limit:String(limit),status});
   if(search.trim())query.set("search",search.trim());if(campusId)query.set("campusId",campusId);
   const response=await fetch("/api/school/students?"+query.toString(),{credentials:"same-origin",cache:"no-store"});
   const result=await response.json() as {students?:Student[];total?:number}&ApiError;
   if(!response.ok)throw new Error(result.error??"Chargement des élèves impossible.");
   setStudents(result.students??[]);setTotal(result.total??0);
  }catch(cause){
   let recovered=false;
   if(cause instanceof TypeError&&syncClient){
    try{
     if(await syncClient.isInitialized()){
      const local=await syncClient.localStudents();
      const filtered=local.filter(s=>(status===""||s.status===status)&&(!campusId||s.campusId===campusId)&&(!search.trim()||[s.admissionNumber,s.firstName,s.lastName].some(v=>v.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))).sort((a,b)=>a.lastName.localeCompare(b.lastName)||a.firstName.localeCompare(b.firstName));
      setTotal(filtered.length);setStudents(filtered.slice((page-1)*limit,page*limit));setError("");setNotice("Serveur inaccessible : affichage de la copie locale chiffrée.");recovered=true;
     }
    }catch(localError){console.error("[KlarySmart sync] Lecture locale de secours impossible.",localError);}
   }
   if(!recovered)setError(cause instanceof Error?cause.message:"Erreur de chargement.");
  }
  finally{setLoading(false);}
 },[page,search,campusId,status,syncClient,offlineMode]);
 useEffect(()=>{void load();},[load]);
 useEffect(()=>{
  const refresh=()=>{void load();};
  window.addEventListener("offline",refresh);
  window.addEventListener("klarysmart:sync-settled",refresh);
  return()=>{window.removeEventListener("offline",refresh);window.removeEventListener("klarysmart:sync-settled",refresh);};
 },[load]);

 async function submitStudent(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setSaving(true);setError("");setNotice("");
  try{
   if(!syncClient)throw new Error("Synchronisation non initialisée. Connectez-vous puis réessayez.");
   const student:LocalStudent={id:crypto.randomUUID(),admissionNumber,firstName:firstName.trim(),lastName:lastName.trim(),dateOfBirth:dateOfBirth||null,campusId:newCampus||null,status:"ACTIVE",syncVersion:1};
   await syncClient.enqueueStudentMutation(student,"CREATE");
   window.dispatchEvent(new Event("klarysmart:sync"));
   setStudents(current=>[student as Student,...current]);setTotal(value=>value+1);
   setAdmissionNumber("");setFirstName("");setLastName("");setDateOfBirth("");setNewCampus("");setPage(1);setStatus("ACTIVE");setNotice("Inscription enregistrée localement et mise en file de synchronisation.");
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur de création.");}
  finally{setSaving(false);}
 }
 async function loadEnrollmentData(student:Student){
  setLoadingEnrollments(true);setEnrollmentHistory([]);setClassOptions([]);setAcademicYear(null);setClassChoice("");
  try{
   const [yearsResponse,enrollmentsResponse]=await Promise.all([
    fetch("/api/school/academic-years",{credentials:"same-origin",cache:"no-store"}),
    fetch("/api/school/enrollments?studentId="+encodeURIComponent(student.id)+"&limit=100",{credentials:"same-origin",cache:"no-store"})
   ]);
   const yearsResult=await yearsResponse.json() as {academicYears?:AcademicYear[]}&ApiError;
   const enrollmentsResult=await enrollmentsResponse.json() as {enrollments?:Enrollment[]}&ApiError;
   if(!yearsResponse.ok)throw new Error(yearsResult.error??"Impossible de charger les années scolaires.");
   if(!enrollmentsResponse.ok)throw new Error(enrollmentsResult.error??"Impossible de charger l’historique des affectations.");
   const years=yearsResult.academicYears??[];const activeYear=years.find(year=>year.status==="ACTIVE")??null;
   const history=(enrollmentsResult.enrollments??[]).filter(item=>item.studentId===student.id);
   setAcademicYear(activeYear);setEnrollmentHistory(history);
   if(activeYear){
    const response=await fetch("/api/school/classes?academicYearId="+encodeURIComponent(activeYear.id)+"&limit=1000",{credentials:"same-origin",cache:"no-store"});
    const result=await response.json() as {classes?:SchoolClass[]}&ApiError;
    if(!response.ok)throw new Error(result.error??"Impossible de charger les classes.");
    setClassOptions(result.classes??[]);
   }
  }catch(cause){setError(cause instanceof Error?cause.message:"Impossible de charger les affectations.");}
  finally{setLoadingEnrollments(false);}
 }
 async function saveEnrollment(){
  if(!selected||!classChoice||enrollmentSaving)return;
  if(!navigator.onLine){setError("L’affectation à une classe nécessite une connexion Internet.");return;}
  setEnrollmentSaving(true);setError("");setNotice("");
  try{
   const current=enrollmentHistory.find(item=>item.status==="ACTIVE"&&item.academicYearId===academicYear?.id);
   const response=await fetch("/api/school/enrollments",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({studentId:selected.id,schoolClassId:classChoice,...(current?{replaceEnrollmentId:current.id}:{})})});
   const result=await response.json() as ApiError;if(!response.ok)throw new Error(result.error??"Affectation impossible.");
   await loadEnrollmentData(selected);setNotice(current?"Changement de classe enregistré. L’ancienne affectation est conservée dans l’historique.":"Élève affecté à sa classe.");
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur d’affectation.");}
  finally{setEnrollmentSaving(false);}
 }
 async function withdrawStudentEnrollment(enrollment:Enrollment){
  if(!selected||enrollmentSaving)return;
  if(!window.confirm("Retirer "+selected.firstName+" "+selected.lastName+" de la classe "+enrollment.className+" ? L’historique sera conservé."))return;
  setEnrollmentSaving(true);setError("");setNotice("");
  try{
   const response=await fetch("/api/school/enrollments/"+enrollment.id,{method:"PATCH",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({status:"WITHDRAWN"})});
   const result=await response.json() as ApiError;if(!response.ok)throw new Error(result.error??"Retrait de la classe impossible.");
   await loadEnrollmentData(selected);setNotice("Affectation retirée. Le dossier de l’élève et l’historique sont conservés.");
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur de retrait.");}
  finally{setEnrollmentSaving(false);}
 }
 async function openStudent(student:Student){
  setSelected(student);setEditFirst(student.firstName);setEditLast(student.lastName);setEditDob(student.dateOfBirth?student.dateOfBirth.slice(0,10):"");setEditCampus(student.campusId??"");setGuardians([]);setError("");
  void loadEnrollmentData(student);
  try{const response=await fetch(`/api/school/students/${student.id}/guardians`,{credentials:"same-origin",cache:"no-store"});const result=await response.json() as {guardians?:Guardian[]}&ApiError;if(!response.ok)throw new Error(result.error??"Accès aux responsables refusé.");setGuardians(result.guardians??[]);}
  catch(cause){setError(cause instanceof Error?cause.message:"Impossible de charger les responsables.");}
 }
 async function updateStudent(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!selected)return;setSaving(true);setError("");setNotice("");
  try{
   if(!syncClient)throw new Error("Synchronisation non initialisée. Connectez-vous puis réessayez.");
   const updated:LocalStudent={...selected,firstName:editFirst.trim(),lastName:editLast.trim(),dateOfBirth:editDob||null,campusId:editCampus||null,syncVersion:selected.syncVersion+1};
   await syncClient.enqueueStudentMutation(updated,"UPDATE");
   window.dispatchEvent(new Event("klarysmart:sync"));
   setSelected(updated);setStudents(current=>current.map(student=>student.id===updated.id?updated as Student:student));
   setNotice("Modification enregistrée localement et mise en file de synchronisation.");
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur de modification.");}
  finally{setSaving(false);}
 }
 async function archiveStudent(){
  if(!selected||archiving)return;
  const label=selected.lastName+", "+selected.firstName;
  if(!window.confirm("Archiver le dossier de "+label+" ? "+String.fromCharCode(10,10)+"Le dossier sera retiré du registre actif, sans suppression définitive de son historique."))return;
  setArchiving(true);setError("");setNotice("");
  try{
   if(!syncClient)throw new Error("Synchronisation locale non initialisée. Connectez-vous une première fois pour préparer cet appareil.");
   await syncClient.enqueueStudentDeletion(selected);
   window.dispatchEvent(new Event("klarysmart:sync"));
   setStudents(current=>current.filter(student=>student.id!==selected.id));
   setTotal(value=>Math.max(0,value-1));
   setSelected(null);setGuardians([]);
   setNotice("Archivage enregistré localement. Il sera appliqué par le serveur dès que la synchronisation sera disponible.");
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur lors de la mise en file de l’archivage.");}
  finally{setArchiving(false);}
 }
 async function beginEditGuardian(guardian:Guardian){
  setEditingGuardian(guardian);setEditGuardianRelationship(guardian.relationship);setEditGuardianPrimary(guardian.isPrimary);
  setEditLegal(guardian.isLegalGuardian);setEditCustody(guardian.hasCustody);setEditPickup(guardian.canPickup);setEditEmergency(guardian.isEmergencyContact);setEditEmergencyPriority(String(guardian.emergencyPriority??1));
 }
 async function saveGuardian(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!selected||!editingGuardian)return;setSaving(true);setError("");setNotice("");
  try{
   const response=await fetch(`/api/school/students/${selected.id}/guardians/${editingGuardian.id}`,{method:"PATCH",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({relationship:editGuardianRelationship,isPrimary:editGuardianPrimary,isLegalGuardian:editLegal,hasCustody:editCustody,canPickup:editPickup,isEmergencyContact:editEmergency,emergencyPriority:editEmergency?Number(editEmergencyPriority):null})});
   const result=await response.json() as ApiError;if(!response.ok)throw new Error(result.error??"Modification des autorisations impossible.");
   const refreshed=await fetch(`/api/school/students/${selected.id}/guardians`,{credentials:"same-origin",cache:"no-store"});
   const list=await refreshed.json() as {guardians?:Guardian[]}&ApiError;if(!refreshed.ok)throw new Error(list.error??"Actualisation des responsables impossible.");
   setGuardians(list.guardians??[]);setEditingGuardian(null);setNotice("Autorisations individuelles mises à jour.");
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur de modification.");}
  finally{setSaving(false);}
 }
 async function removeGuardian(guardian:Guardian){
  if(!selected||saving)return;
  if(!window.confirm("Retirer "+guardian.firstName+" "+guardian.lastName+" de ce dossier ? Sa fiche de responsable ne sera pas supprimée de l’établissement."))return;
  setSaving(true);setError("");setNotice("");
  try{
   const response=await fetch(`/api/school/students/${selected.id}/guardians/${guardian.id}`,{method:"DELETE",credentials:"same-origin",headers:{Accept:"application/json"}});
   const result=await response.json() as ApiError;if(!response.ok)throw new Error(result.error??"Retrait du responsable impossible.");
   setGuardians(current=>current.filter(item=>item.id!==guardian.id));if(editingGuardian?.id===guardian.id)setEditingGuardian(null);
   setNotice("Responsable retiré de ce dossier. Sa fiche établissement est conservée.");
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur de retrait.");}
  finally{setSaving(false);}
 }
 async function addGuardian(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!selected)return;setSaving(true);setError("");setNotice("");
  try{
   const response=await fetch(`/api/school/students/${selected.id}/guardians`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({firstName:guardianFirst,lastName:guardianLast,relationship,phone,email,isPrimary:primary,isLegalGuardian:newLegal,hasCustody:newCustody,canPickup:newPickup,isEmergencyContact:newEmergency,emergencyPriority:newEmergency?Number(newEmergencyPriority):null})});
   const result=await response.json() as {guardian?:Guardian}&ApiError;if(!response.ok)throw new Error(result.error??"Ajout du responsable impossible.");
   setGuardians(current=>[...current,result.guardian!]);setGuardianFirst("");setGuardianLast("");setPhone("");setEmail("");setPrimary(true);setNewLegal(false);setNewCustody(false);setNewPickup(false);setNewEmergency(false);setNewEmergencyPriority("1");setNotice("Responsable ajouté avec ses autorisations individuelles."); 
  }catch(cause){setError(cause instanceof Error?cause.message:"Erreur d’ajout.");}
  finally{setSaving(false);}
 }
 const pages=Math.max(1,Math.ceil(total/limit));
 return <div className="students-workspace">
  <section className="students-toolbar panel">
   <div className="student-search"><label htmlFor="student-search">Rechercher un élève</label><input id="student-search" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Nom, prénom ou numéro d’admission"/></div>
   <div><label htmlFor="student-campus-filter">Campus</label><select id="student-campus-filter" value={campusId} onChange={e=>{setCampusId(e.target.value);setPage(1);}}><option value="">Tous les campus</option>{campuses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
   <div><label htmlFor="student-status-filter">Statut</label><select id="student-status-filter" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="ACTIVE">Actifs</option><option value="WITHDRAWN">Retirés</option><option value="GRADUATED">Diplômés</option><option value="ARCHIVED">Archivés</option></select></div>
   <span className="students-total">{total} résultat(s)</span>
  </section>
  <div className="students-grid">
   <section className="panel students-list-panel">
    <div className="panel-head"><h3>Registre des élèves</h3><span>Page {page} / {pages}</span></div>
    {error?<p className="campus-message error" role="alert">{error}</p>:null}{notice?<p className="campus-message success" role="status">{notice}</p>:null}
    {loading?<p className="campus-empty">Chargement du registre…</p>:students.length===0?<p className="campus-empty">Aucun élève ne correspond à ces critères.</p>:students.map(student=><button type="button" className={selected?.id===student.id?"student-row selected":"student-row"} key={student.id} onClick={()=>void openStudent(student)}>
      <span className="student-initials">{student.firstName.slice(0,1)}{student.lastName.slice(0,1)}</span>
      <span className="student-row-main"><strong>{student.lastName}, {student.firstName}</strong><small>{student.admissionNumber} · {student.campusName??"Campus non défini"}</small></span>
      <span className="student-status">{student.status==="ACTIVE"?"Actif":student.status==="WITHDRAWN"?"Retiré":student.status==="GRADUATED"?"Diplômé":"Archivé"}</span>
    </button>)}
    <div className="student-pagination"><button type="button" disabled={page<=1||loading} onClick={()=>setPage(p=>p-1)}>Précédent</button><span>{page} / {pages}</span><button type="button" disabled={page>=pages||loading} onClick={()=>setPage(p=>p+1)}>Suivant</button></div>
   </section>
   <div className="students-side">
    <section className="panel student-create-panel">
     <div className="panel-head"><h3>Nouvelle inscription</h3><span>Dossier élève</span></div>
     <form className="student-form" onSubmit={submitStudent}>
      <label htmlFor="admission-number">Numéro d’admission</label><input id="admission-number" required maxLength={40} value={admissionNumber} onChange={e=>setAdmissionNumber(e.target.value.toUpperCase())} placeholder="Ex. 2026-001"/>
      <div className="student-form-two"><div><label htmlFor="student-first">Prénom</label><input id="student-first" required maxLength={100} value={firstName} onChange={e=>setFirstName(e.target.value)} /></div><div><label htmlFor="student-last">Nom</label><input id="student-last" required maxLength={100} value={lastName} onChange={e=>setLastName(e.target.value)}/></div></div>
      <div className="student-form-two"><div><label htmlFor="student-dob">Date de naissance (facultatif)</label><input id="student-dob" type="date" value={dateOfBirth} onChange={e=>setDateOfBirth(e.target.value)}/></div><div><label htmlFor="student-campus">Campus</label><select id="student-campus" value={newCampus} onChange={e=>setNewCampus(e.target.value)}><option value="">Non défini</option>{campuses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div></div>
      <button className="primary-button" type="submit" disabled={saving}>{saving?"Enregistrement…":"＋ Enregistrer l’élève"}</button>
     </form>
    </section>
    {selected?<section className="panel student-create-panel">
     <div className="panel-head"><h3>Modifier le dossier</h3><span>{selected.admissionNumber}</span></div>
     <form className="student-form" onSubmit={updateStudent}>
      <div className="student-form-two"><div><label htmlFor="edit-student-first">Prénom</label><input id="edit-student-first" required maxLength={100} value={editFirst} onChange={e=>setEditFirst(e.target.value)}/></div><div><label htmlFor="edit-student-last">Nom</label><input id="edit-student-last" required maxLength={100} value={editLast} onChange={e=>setEditLast(e.target.value)}/></div></div>
      <div className="student-form-two"><div><label htmlFor="edit-student-dob">Date de naissance</label><input id="edit-student-dob" type="date" value={editDob} onChange={e=>setEditDob(e.target.value)}/></div><div><label htmlFor="edit-student-campus">Campus</label><select id="edit-student-campus" value={editCampus} onChange={e=>setEditCampus(e.target.value)}><option value="">Non défini</option>{campuses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div></div>
      <button className="primary-button" type="submit" disabled={saving||archiving}>{saving?"Enregistrement…":"Enregistrer les modifications"}</button>
     </form>
     <button className="secondary-button" type="button" onClick={()=>void archiveStudent()} disabled={archiving||saving||!syncClient} aria-label={"Archiver "+selected.firstName+" "+selected.lastName}>{archiving?"Archivage…":"Archiver le dossier"}</button>
     {!syncClient?<p className="campus-empty">Initialisez d’abord la copie locale pour archiver ce dossier.</p>:null}
    </section>:null}
    {selected?<section className="panel student-create-panel">
     <div className="panel-head"><h3>Inscription et affectation</h3><span>{academicYear?.name??"Aucune année active"}</span></div>
     {loadingEnrollments?<p className="campus-empty">Chargement des affectations…</p>:<>
      {academicYear?<>
       {enrollmentHistory.find(item=>item.status==="ACTIVE"&&item.academicYearId===academicYear.id)?<p className="campus-message success">Classe actuelle : <strong>{enrollmentHistory.find(item=>item.status==="ACTIVE"&&item.academicYearId===academicYear.id)?.className}</strong></p>:<p className="campus-empty">Aucune classe attribuée pour l’année active.</p>}
       <div className="student-form">
        <label htmlFor="student-class-choice">{enrollmentHistory.some(item=>item.status==="ACTIVE"&&item.academicYearId===academicYear.id)?"Changer de classe":"Affecter à une classe"}</label>
        <select id="student-class-choice" value={classChoice} onChange={e=>setClassChoice(e.target.value)}>
         <option value="">Sélectionner une classe</option>
         {classOptions.filter(item=>item.id!==enrollmentHistory.find(enrollment=>enrollment.status==="ACTIVE"&&enrollment.academicYearId===academicYear.id)?.schoolClassId).map(item=><option key={item.id} value={item.id} disabled={item.capacity!==null&&item.enrolledCount>=item.capacity}>{item.name} · {item.gradeLevel} ({item.enrolledCount}{item.capacity!==null?"/"+item.capacity:""} élèves)</option>)}
        </select>
        <button className="primary-button" type="button" onClick={()=>void saveEnrollment()} disabled={!classChoice||enrollmentSaving}>{enrollmentSaving?"Enregistrement…":"＋ Enregistrer l’affectation"}</button>
       </div>
      </>:<p className="campus-empty">Activez une année scolaire avant d’affecter les élèves à une classe.</p>}
      <div className="guardian-row"><strong>Historique des affectations</strong></div>
      {enrollmentHistory.length===0?<p className="campus-empty">Aucune affectation antérieure.</p>:enrollmentHistory.map(item=><div className="guardian-row" key={item.id}>
       <strong>{item.className}</strong><small>{item.academicYearName} · {item.status==="ACTIVE"?"Active":"Retirée"}</small>
       <small>Inscription : {new Date(item.enrolledAt).toLocaleDateString("fr-FR")}{item.withdrawnAt?" · Retrait : "+new Date(item.withdrawnAt).toLocaleDateString("fr-FR"):""}</small>
       {item.status==="ACTIVE"?<button className="secondary-button" type="button" onClick={()=>void withdrawStudentEnrollment(item)} disabled={enrollmentSaving}>Retirer de cette classe</button>:null}
      </div>)}
     </>}
    </section>:null}
    <section className="panel guardian-panel">
     <div className="panel-head"><h3>Responsables légaux</h3><span>{selected?selected.firstName+" "+selected.lastName:"Sélectionnez un élève"}</span></div>
     {!selected?<p className="campus-empty">Sélectionnez un élève dans le registre pour consulter ou ajouter ses responsables.</p>:<>
      {guardians.length===0?<p className="campus-empty">Aucun responsable enregistré.</p>:guardians.map(g=><div className="guardian-row" key={g.id}><strong>{g.lastName}, {g.firstName}</strong><small>{g.relationship}{g.isPrimary?" · Principal":""}</small><small>{g.phone??g.email??"Aucun contact"}</small><small>{[g.isLegalGuardian?"Autorité légale":"",g.hasCustody?"Garde":"",g.canPickup?"Récupération autorisée":"",g.isEmergencyContact?"Urgence · priorité "+(g.emergencyPriority??"—"):""].filter(Boolean).join(" · ")||"Aucune autorisation particulière"}</small><div className="guardian-actions"><button type="button" className="secondary-button" onClick={()=>beginEditGuardian(g)} disabled={saving}>Modifier</button><button type="button" className="secondary-button" onClick={()=>void removeGuardian(g)} disabled={saving}>Retirer du dossier</button></div></div>)}
      {editingGuardian?<form className="student-form guardian-form" onSubmit={saveGuardian}>
       <p className="guardian-form-title">Autorisations de {editingGuardian.firstName} {editingGuardian.lastName} pour cet élève</p>
       <label htmlFor="edit-guardian-relationship">Relation avec l’élève</label><input id="edit-guardian-relationship" required maxLength={80} value={editGuardianRelationship} onChange={e=>setEditGuardianRelationship(e.target.value)}/>
       <label className="guardian-primary"><input type="checkbox" checked={editGuardianPrimary} onChange={e=>setEditGuardianPrimary(e.target.checked)}/> Responsable principal</label>
       <label className="guardian-primary"><input type="checkbox" checked={editLegal} onChange={e=>setEditLegal(e.target.checked)}/> Autorité légale</label>
       <label className="guardian-primary"><input type="checkbox" checked={editCustody} onChange={e=>setEditCustody(e.target.checked)}/> Détient la garde de l’élève</label>
       <label className="guardian-primary"><input type="checkbox" checked={editPickup} onChange={e=>setEditPickup(e.target.checked)}/> Autorisé à récupérer l’élève</label>
       <label className="guardian-primary"><input type="checkbox" checked={editEmergency} onChange={e=>setEditEmergency(e.target.checked)}/> Contact d’urgence</label>
       {editEmergency?<label htmlFor="edit-emergency-priority">Priorité du contact d’urgence (1 à 20)<input id="edit-emergency-priority" type="number" min="1" max="20" required value={editEmergencyPriority} onChange={e=>setEditEmergencyPriority(e.target.value)}/></label>:null}
       <p className="campus-empty">Ces autorisations concernent uniquement ce dossier élève. Les coordonnées de la fiche centrale ne sont pas modifiées.</p>
       <div className="student-form-two"><button className="primary-button" type="submit" disabled={saving}>{saving?"Enregistrement…":"Enregistrer les autorisations"}</button><button className="secondary-button" type="button" onClick={()=>setEditingGuardian(null)} disabled={saving}>Annuler</button></div>
      </form>:null}
      <form className="student-form guardian-form" onSubmit={addGuardian}>
       <p className="guardian-form-title">Ajouter un responsable</p>
       <div className="student-form-two"><div><label htmlFor="guardian-first">Prénom</label><input id="guardian-first" required maxLength={100} value={guardianFirst} onChange={e=>setGuardianFirst(e.target.value)}/></div><div><label htmlFor="guardian-last">Nom</label><input id="guardian-last" required maxLength={100} value={guardianLast} onChange={e=>setGuardianLast(e.target.value)}/></div></div>
       <div><label htmlFor="guardian-relationship">Relation avec l’élève</label><input id="guardian-relationship" required maxLength={80} value={relationship} onChange={e=>setRelationship(e.target.value)} placeholder="Libellé libre, selon les usages de l’établissement"/></div>
       <div className="student-form-two"><div><label htmlFor="guardian-phone">Téléphone</label><input id="guardian-phone" type="tel" maxLength={30} value={phone} onChange={e=>setPhone(e.target.value)}/></div><div><label htmlFor="guardian-email">E-mail</label><input id="guardian-email" type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></div></div>
       <label className="guardian-primary"><input type="checkbox" checked={primary} onChange={e=>setPrimary(e.target.checked)}/> Responsable principal</label>
       <label className="guardian-primary"><input type="checkbox" checked={newLegal} onChange={e=>setNewLegal(e.target.checked)}/> Autorité légale</label>
       <label className="guardian-primary"><input type="checkbox" checked={newCustody} onChange={e=>setNewCustody(e.target.checked)}/> Détient la garde de l’élève</label>
       <label className="guardian-primary"><input type="checkbox" checked={newPickup} onChange={e=>setNewPickup(e.target.checked)}/> Autorisé à récupérer l’élève</label>
       <label className="guardian-primary"><input type="checkbox" checked={newEmergency} onChange={e=>setNewEmergency(e.target.checked)}/> Contact d’urgence</label>
       {newEmergency?<label htmlFor="new-emergency-priority">Priorité du contact d’urgence (1 à 20)<input id="new-emergency-priority" type="number" min="1" max="20" required value={newEmergencyPriority} onChange={e=>setNewEmergencyPriority(e.target.value)}/></label>:null}
       <button className="primary-button" type="submit" disabled={saving}>{saving?"Enregistrement…":"＋ Ajouter le responsable"}</button>
      </form>
     </>}
    </section>
   </div>
  </div>
 </div>;
}

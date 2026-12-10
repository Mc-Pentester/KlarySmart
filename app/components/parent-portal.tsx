"use client";
import { useEffect,useMemo,useState } from "react";
import { LogoutButton } from "./logout-button";

type Attendance={date:string;status:string;reason:string|null};
type ReportCard={id:string;period:string;issuedAt:string};
type Child={studentId:string;firstName:string;lastName:string;admissionNumber:string;enrollmentId:string|null;className:string|null;academicYear:string|null;attendance:Attendance[];reportCards:ReportCard[]};
const statusLabel:Record<string,string>={PRESENT:"Présent",ABSENT:"Absent",LATE:"En retard",EXCUSED:"Absence justifiée"};
function dateLabel(value:string){const d=new Date(value+"T12:00:00");return Number.isNaN(d.getTime())?value:new Intl.DateTimeFormat("fr-FR",{dateStyle:"medium"}).format(d);}
export function ParentPortal(){
 const [children,setChildren]=useState<Child[]>([]),[selected,setSelected]=useState(""),[loading,setLoading]=useState(true),[error,setError]=useState("");
 useEffect(()=>{let active=true;(async()=>{try{const r=await fetch("/api/portal/parent",{credentials:"same-origin",cache:"no-store"});if(!r.ok)throw new Error(r.status===401?"Votre session a expiré. Reconnectez-vous.":"Impossible de charger votre espace parent.");const data=await r.json() as {children?:Child[]};if(active){const list=Array.isArray(data.children)?data.children:[];setChildren(list);setSelected(list[0]?.studentId??"");}}catch(e){if(active)setError(e instanceof Error?e.message:"Service indisponible.");}finally{if(active)setLoading(false);}})();return()=>{active=false;};},[]);
 const child=useMemo(()=>children.find(x=>x.studentId===selected)??null,[children,selected]);
 return <main className="parent-portal">
  <header className="parent-header"><a href="/portail/parents" className="parent-brand"><img src="/brand/klarysmart-logo.svg" alt="KlarySmart"/></a><div><span className="parent-kicker">ESPACE FAMILLE</span><h1>Suivi scolaire</h1><p>Consultez les informations scolaires des enfants rattachés à votre compte.</p></div><div className="parent-header-actions"><span className="parent-secure">🔒 Accès privé</span><LogoutButton/></div></header>
  {loading?<section className="parent-panel" aria-live="polite">Chargement de vos informations…</section>:error?<section className="parent-panel parent-error" role="alert">{error}</section>:children.length===0?<section className="parent-empty"><div className="parent-empty-icon">⌂</div><h2>Aucun enfant rattaché</h2><p>Aucun dossier scolaire n’est actuellement associé à votre compte. Contactez l’administration de l’établissement pour faire vérifier et activer le rattachement.</p></section>:<>
   <section className="parent-child-picker"><div><span className="parent-kicker">MES ENFANTS</span><strong>{children.length} dossier{children.length>1?"s":""} accessible{children.length>1?"s":""}</strong></div><label htmlFor="parent-child">Dossier consulté<select id="parent-child" value={selected} onChange={e=>setSelected(e.target.value)}>{children.map(c=><option key={c.studentId} value={c.studentId}>{c.firstName} {c.lastName}</option>)}</select></label></section>
   {child?<><section className="parent-student-card"><div className="parent-avatar">{child.firstName.slice(0,1)}{child.lastName.slice(0,1)}</div><div><span className="parent-kicker">DOSSIER SCOLAIRE</span><h2>{child.firstName} {child.lastName}</h2><p>Matricule : {child.admissionNumber||"Non renseigné"}</p></div><div className="parent-class"><strong>{child.className??"Classe non affectée"}</strong><span>{child.academicYear??"Année scolaire non renseignée"}</span></div></section>
   <div className="parent-section-title"><div><span className="parent-kicker">VIE SCOLAIRE</span><h2>Présences récentes</h2></div><span>20 dernières entrées maximum</span></div>
   <section className="parent-panel">{child.attendance.length===0?<p className="parent-muted">Aucune présence n’a été enregistrée pour ce dossier.</p>:<div className="parent-record-list">{child.attendance.map((a,i)=><article key={a.date+"-"+i}><div><strong>{dateLabel(a.date)}</strong>{a.reason?<small>{a.reason}</small>:null}</div><span className={"parent-status "+(a.status==="PRESENT"?"is-good":a.status==="ABSENT"?"is-alert":"")}>{statusLabel[a.status]??a.status}</span></article>)}</div>}</section>
   <div className="parent-section-title"><div><span className="parent-kicker">RÉSULTATS</span><h2>Bulletins scolaires</h2></div><span>Documents officiellement émis</span></div>
   <section className="parent-panel">{child.reportCards.length===0?<p className="parent-muted">Aucun bulletin n’a encore été publié pour ce dossier. Les brouillons et résultats non publiés ne sont pas affichés.</p>:<div className="parent-record-list">{child.reportCards.map(card=><article key={card.id}><div><strong>{card.period}</strong><small>Émis le {dateLabel(card.issuedAt.slice(0,10))}</small></div><span className="parent-status is-good">Publié</span></article>)}</div>}</section>
   <p className="parent-footnote">Consultation en lecture seule. Pour toute correction ou question, veuillez contacter l’administration de votre établissement.</p></>:null}
  </>}
  <footer className="parent-footer">KlarySmart · Portail parents · Vos accès sont limités aux dossiers explicitement rattachés à votre compte.</footer>
 </main>;
}

"use client";
import {useEffect,useState} from "react";
import {usePathname} from "next/navigation";
import {LogoutButton} from "./logout-button";

const navigation=[
 {title:"Vue d'ensemble",href:"/",icon:"⌂"},
 {title:"Élèves",href:"/eleves",icon:"♙"},
 {title:"Responsables légaux",href:"/responsables",icon:"♧"},
 {title:"Présences",href:"/presences",icon:"◷"},
 {title:"Notes & évaluations",href:"/notes",icon:"▤"},
 {title:"Bulletins scolaires",href:"/bulletins",icon:"▧"},
 {title:"Emploi du temps",href:"/timetable",icon:"◷"},
 {title:"Finances",href:"/finances",icon:"＄"},
 {title:"Rapports & statistiques",href:"/rapports",icon:"▥"},
 {title:"Contrats du personnel",href:"/contrats",icon:"▤"},
 {title:"Présences du personnel",href:"/presences-personnel",icon:"◷"},
 {title:"Paie du personnel",href:"/paie-personnel",icon:"＄"},
 {title:"Communications",href:"/communications",icon:"✉"},
 {title:"Campus",href:"/campus",icon:"⌂"},
 {title:"Classes & affectations",href:"/classes",icon:"▦"},
 {title:"Utilisateurs & accès",href:"/utilisateurs",icon:"♧"},
];
export function Sidebar(){
 const pathname=usePathname();const [online,setOnline]=useState(true);const [mounted,setMounted]=useState(false);
 useEffect(()=>{setMounted(true);const update=()=>setOnline(navigator.onLine);update();window.addEventListener("online",update);window.addEventListener("offline",update);return()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update);};},[]);
 return <aside className="sidebar">
  <a className="brand" href="/" aria-label="KlarySmart accueil"><img className="brand-logo" src="/brand/klarysmart-logo.svg" alt="KlarySmart — La gestion scolaire, intelligemment simplifiée."/></a>
  <div className="school-switcher"><span className="school-avatar">É</span><span><strong>Mon établissement</strong><small>Espace établissement</small></span><span className="switch-chevron">⌄</span></div>
  <p className="nav-caption">ESPACE DE TRAVAIL</p>
  <nav aria-label="Navigation principale">{navigation.map(item=>{const active=mounted&&(item.href==="/" ? pathname==="/" : pathname===item.href||pathname.startsWith(item.href+"/"));return <a aria-current={active?"page":undefined} className={active?"nav-link active":"nav-link"} href={item.href} key={item.href}><span className="nav-icon" aria-hidden="true">{item.icon}</span><span>{item.title}</span>{active?<span className="active-dot"/>:null}</a>;})}</nav>
  <div className="sidebar-bottom">
   <div className="connection" role="status"><span className="connection-dot" style={{background:online?"var(--teal)":"#c17b35"}}/><span><strong>Réseau {online?"disponible":"hors ligne"}</strong><small>Cloud facultatif · état réseau du navigateur</small></span></div>
   <a className="nav-link settings-link" aria-current={mounted&&pathname==="/parametres"?"page":undefined} href="/parametres"><span className="nav-icon">⚙</span><span>Paramètres</span></a>
   <div className="profile">
    <span className="profile-avatar" aria-hidden="true">KS</span>
    <span className="profile-identity"><strong>Compte connecté</strong><small>Session active</small></span>
    <details className="profile-actions">
     <summary className="profile-menu" aria-label="Ouvrir les options du compte" title="Options du compte">•••</summary>
     <div className="profile-popover" aria-label="Options du compte">
      <a href="/parametres">Paramètres</a>
      <a href="/utilisateurs">Utilisateurs & accès</a>
     </div>
    </details>
    <LogoutButton/>
   </div>
  </div>
 </aside>;
}

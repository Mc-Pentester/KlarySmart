"use client";
import {useCallback,useEffect,useState} from "react";
type Announcement={id:string;title:string;body:string;audience:string;publishedAt:string|null;expiresAt:string|null};
type Notification={id:string;category:string;title:string;body:string;href:string|null;readAt:string|null;createdAt:string};
function dateLabel(value:string|null){if(!value)return "";const d=new Date(value);return Number.isNaN(d.getTime())?value:new Intl.DateTimeFormat("fr-FR",{dateStyle:"medium",timeStyle:"short"}).format(d);}
export function PortalCommunications(){
 const [announcements,setAnnouncements]=useState<Announcement[]>([]),[notifications,setNotifications]=useState<Notification[]>([]),[unread,setUnread]=useState(0),[error,setError]=useState(""),[busy,setBusy]=useState("");
 const load=useCallback(async()=>{try{const r=await fetch("/api/portal/communications",{credentials:"same-origin",cache:"no-store"});if(!r.ok)throw new Error(r.status===403?"Aucun accès de communication actif pour ce compte.":"Impossible de charger les communications.");const d=await r.json() as {announcements?:Announcement[];notifications?:Notification[];unreadCount?:number};setAnnouncements(Array.isArray(d.announcements)?d.announcements:[]);setNotifications(Array.isArray(d.notifications)?d.notifications:[]);setUnread(Number(d.unreadCount)||0);setError("");}catch(e){setError(e instanceof Error?e.message:"Service indisponible.");}},[]);
 useEffect(()=>{void load();},[load]);
 async function markRead(id:string){setBusy(id);try{const r=await fetch("/api/portal/communications",{method:"PATCH",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({notificationId:id})});if(!r.ok)throw new Error("Impossible de marquer cette notification comme lue.");await load();}catch(e){setError(e instanceof Error?e.message:"Service indisponible.");}finally{setBusy("");}}
 return <section className="parent-panel" aria-labelledby="portal-communications-title">
  <div className="parent-section-title"><div><span className="parent-kicker">COMMUNICATION DE L’ÉTABLISSEMENT</span><h2 id="portal-communications-title">Annonces et notifications</h2></div><span>{unread} non lue{unread>1?"s":""}</span></div>
  {error?<p className="parent-error" role="alert">{error}</p>:null}
  <h3>Annonces publiées</h3>
  {announcements.length===0?<p className="parent-muted">Aucune annonce active pour votre espace.</p>:<div className="parent-record-list">{announcements.map(a=><article key={a.id}><div><strong>{a.title}</strong><small>{dateLabel(a.publishedAt)}{a.expiresAt?" · Expire le "+dateLabel(a.expiresAt):""}</small><p>{a.body}</p></div></article>)}</div>}
  <h3>Ma boîte de notifications</h3>
  {notifications.length===0?<p className="parent-muted">Aucune notification reçue.</p>:<div className="parent-record-list">{notifications.map(n=><article key={n.id}><div><strong>{n.title}</strong><small>{dateLabel(n.createdAt)} · {n.category}</small><p>{n.body}</p>{n.href&&n.href.startsWith("/")&&!n.href.startsWith("//")?<a href={n.href}>Ouvrir</a>:null}</div>{!n.readAt?<button type="button" disabled={busy===n.id} onClick={()=>void markRead(n.id)}>{busy===n.id?"…":"Marquer comme lue"}</button>:<span className="parent-status is-good">Lue</span>}</article>)}</div>}
 </section>;
}

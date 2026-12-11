import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { ContractsManager } from "./contracts-manager";
export const dynamic="force-dynamic";
export default async function ContractsPage(){await requireServerSession();return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement / <strong>Contrats du personnel</strong></div><div className="top-actions"><span className="date-label">Ressources humaines</span></div></header><div className="content"><p className="eyebrow">GESTION DES RESSOURCES HUMAINES</p><h1>Contrats du personnel</h1><p className="subtitle">Centralisez les contrats, leurs périodes, renouvellements, statuts et historiques dans un espace sécurisé.</p><ContractsManager/></div></main></div>;}

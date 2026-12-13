import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";
import { GuardianRegistry } from "../eleves/guardian-registry";
export default async function GuardiansPage(){
 await requireServerSession();
 return <div className="app-shell"><Sidebar/><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement <span aria-hidden="true">/</span> <strong>Responsables légaux</strong></div><div className="top-actions"><span className="date-label">Registre de l’établissement</span></div></header><div className="content"><p className="eyebrow">VIE SCOLAIRE</p><h1>Responsables légaux</h1><p className="subtitle">Centralisez les coordonnées des familles et gérez les liens avec chaque élève.</p><GuardianRegistry/></div></main></div>;
}

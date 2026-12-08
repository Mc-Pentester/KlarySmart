import { notFound } from "next/navigation";
import { Sidebar } from "../components/sidebar";
import { requireServerSession } from "@/src/server/runtime";

const modules: Record<string, { title: string; description: string; icon: string }> = {
  eleves: { title: "Gestion des élèves", description: "Le registre des élèves, les dossiers individuels, les responsables légaux et les inscriptions seront gérés dans cet espace.", icon: "♙" },
  presences: { title: "Présences & absences", description: "L'appel par classe, les retards, les absences justifiées et les notifications aux responsables seront disponibles ici.", icon: "◷" },
  notes: { title: "Notes & évaluations", description: "La saisie des notes, les évaluations, les bulletins et les résultats par période seront regroupés dans cet espace.", icon: "▤" },
  finances: { title: "Finances scolaires", description: "Les frais, échéanciers, paiements, reçus et soldes seront consultables dans ce module avec une traçabilité des opérations.", icon: "＄" },
  campus: { title: "Campus & classes", description: "Configurez les campus et préparez l'organisation des classes. Les opérations seront reliées aux permissions de votre établissement.", icon: "⌂" },
  parametres: { title: "Paramètres", description: "Les paramètres de l'établissement, l'année scolaire, les comptes et les droits seront centralisés ici.", icon: "⚙" },
};

export function generateStaticParams() {
  return Object.keys(modules).map((module) => ({ module }));
}

export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  await requireServerSession();
  const { module } = await params;
  const item = modules[module];
  if (!item) notFound();
  return <div className="app-shell"><Sidebar /><main className="main-area"><header className="topbar"><div className="breadcrumb">Établissement <span aria-hidden="true">/</span> <strong>{item.title}</strong></div><div className="top-actions"><span className="date-label">KlarySmart</span></div></header><div className="content"><p className="eyebrow">MODULE SCOLAIRE</p><h1>{item.title}</h1><p className="subtitle">Un espace clair, organisé et sécurisé pour votre établissement.</p><section className="module-empty"><div className="empty-symbol">{item.icon}</div><h2>Ce module est en cours de raccordement</h2><p>{item.description} Cette page constitue le point d'entrée du module. Les formulaires et listes seront activés avec leurs API, leurs contrôles de permission et leurs règles métier avant toute utilisation de données réelles.</p></section></div></main></div>;
}

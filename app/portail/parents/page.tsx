import { requireServerSession } from "@/src/server/runtime";
import { ParentPortal } from "@/app/components/parent-portal";
export const dynamic="force-dynamic";
export default async function ParentPortalPage(){await requireServerSession();return <ParentPortal/>;}

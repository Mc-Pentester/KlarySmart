import { requireServerSession } from "@/src/server/runtime";
import { StudentPortal } from "@/app/components/student-portal";
export const dynamic="force-dynamic";
export default async function StudentPortalPage(){await requireServerSession();return <StudentPortal/>;}

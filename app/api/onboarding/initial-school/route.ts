import { handleInitialSchoolOnboarding } from "@/src/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleInitialSchoolOnboarding(request);
}

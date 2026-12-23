import assert from "node:assert/strict";
import { test } from "node:test";
import { recordReportCardChange } from "../src/sync/report-card-journal.js";
import type { TenantTransaction } from "../src/auth/tenant-context.js";

test("report-card issuance journal stores the immutable snapshot as a versioned tenant event", async () => {
  const queries:string[]=[];
  const executions:string[]=[];
  const cardId="63000000-0000-4000-8000-000000000001";
  const organizationId="10000000-0000-4000-8000-000000000001";
  const tx={
    $queryRaw:async<T>(parts:TemplateStringsArray):Promise<T>=>{
      const sql=parts.join("?");queries.push(sql);
      if(sql.includes('FROM public."ReportCard"'))return [{
        id:cardId,enrollmentId:"61000000-0000-4000-8000-000000000001",
        academicYearId:"50000000-0000-4000-8000-000000000001",period:"T1",status:"ISSUED",
        snapshot:{student:{studentCode:"KLS-ABCDEFGH",firstName:"Marie"},overallAverageOn20:"17.50"},
        issuedAt:new Date("2026-12-10T00:00:00.000Z"),voidedAt:null,voidReason:null,syncVersion:1,
      }] as T;
      return [] as T;
    },
    $executeRaw:async(parts:TemplateStringsArray)=>{executions.push(parts.join("?"));return 1;},
  } as unknown as TenantTransaction;
  await recordReportCardChange(tx,organizationId,cardId);
  assert.equal(queries.length,1);
  assert.equal(executions.length,2);
  assert.ok(executions[0].includes('INSERT INTO public."SyncOperation"'));
  assert.ok(executions[1].includes('INSERT INTO public."SyncChange"'));
  assert.ok(executions[1].includes("'report_card'"));
  assert.equal(queries[0].includes('JOIN public."Student"'),false);
});

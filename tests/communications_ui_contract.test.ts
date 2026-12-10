import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

function source(path: string): string {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

test("parent portal mounts announcements, finance view and private messaging", () => {
  const page = source("app/components/parent-portal.tsx");
  assert.match(page, /<PortalCommunications\s*\/>/);
  assert.match(page, /<ParentPrivateMessages\s*\/>/);
  assert.match(page, /Factures et paiements/);
  assert.match(page, /Reçus de paiement/);
});

test("student portal receives school communications without family finance details", () => {
  const page = source("app/components/student-portal.tsx");
  assert.match(page, /<PortalCommunications\s*\/>/);
  assert.doesNotMatch(page, /financeTotals|invoiceNumber|receiptNumber|Informations financières/);
});

test("staff communications page mounts announcements, inbox and private messages", () => {
  const page = source("app/communications/page.tsx");
  assert.match(page, /<AnnouncementsManager\s*\/>/);
  assert.match(page, /<StaffNotificationsCenter\s*\/>/);
  assert.match(page, /<SchoolMessagesManager\s*\/>/);
});

test("portal communication UI exposes finance and message preferences and safe notification links", () => {
  const page = source("app/components/portal-communications.tsx");
  assert.match(page, /\/api\/portal\/communications/);
  assert.match(page, /\/api\/notifications\/preferences/);
  assert.match(page, /\[\[\"finance\",\"Informations financières\"\]\]/);
  assert.match(page, /\[\[\"messages\",\"Messages privés\"\]\]/);
  assert.match(page, /n\.href\.startsWith\("\/"\)&&!n\.href\.startsWith\("\/\/"\)/);
});

test("parent and staff messaging controls call their authenticated conversation APIs", () => {
  const parent = source("app/components/parent-private-messages.tsx");
  const staff = source("app/communications/messages-manager.tsx");
  assert.match(parent, /fetch\("\/api\/portal\/messages"/);
  assert.match(parent, /markRead:true/);
  assert.match(staff, /fetch\("\/api\/school\/messages"/);
  assert.match(staff, /Clôturer cette conversation/);
});

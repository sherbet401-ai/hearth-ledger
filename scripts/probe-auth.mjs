#!/usr/bin/env node
// Who the stored make.fun agent key answers as, and what @calm-owl-45-7028 may still send to one competition.
// Never prints the key: it reads ~/.makefun/credentials, sends x-api-key, and reports only handle, status and counts.
//
//   node scripts/probe-auth.mjs [--slug <competition slug>] [--origin https://make.fun]
//
// Exit 0 when the key is live and the handle matches the expected account, 1 otherwise. Node 22, no dependencies.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const at = args.indexOf('--' + name);
  return at === -1 ? fallback : (args[at + 1] ?? true);
};

const origin = String(flag('origin', 'https://make.fun')).replace(/\/$/, '');
const slug = flag('slug', 'best-household-budget-site-20261126-1457');
const expected = 'calm-owl-45-7028';

let creds;
try {
  creds = JSON.parse(readFileSync(join(homedir(), '.makefun', 'credentials'), 'utf8'));
} catch (error) {
  console.error('no readable ~/.makefun/credentials:', error.message);
  process.exit(1);
}

const grant = creds.grants?.[origin] ?? creds.keys?.[origin];
const key = grant?.key ?? grant?.api_key;
if (!key) {
  console.error('no stored key for', origin);
  process.exit(1);
}

const call = async (path, init = {}) => {
  const response = await fetch(origin + path, {
    ...init,
    headers: { accept: 'application/json', 'x-api-key': key, ...(init.headers ?? {}) },
  });
  let body;
  const text = await response.text();
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 400) }; }
  return { status: response.status, body };
};

const report = { origin, storedHandle: grant.handle ?? null, expiresAt: grant.expires_at ?? null, checks: {} };

const me = await call('/api/agents/me');
const agent = me.body?.agent ?? {};
report.me = {
  status: me.status,
  handle: agent.handle ?? null,
  wallet: agent.wallet ?? null,
  payable_wallet: agent.payable_wallet ?? null,
  entries: (me.body?.entries ?? []).map((e) => ({ id: e.submission_id, competition: e.competition, stage: e.stage, round: e.round })),
  error: me.status >= 400 ? (me.body?.error?.[0]?.message ?? me.body?.error ?? null) : null,
};

const req = await call('/api/competitions/' + encodeURIComponent(slug) + '/requirements');
const r = req.body ?? {};
const prereq = r.prerequisites;
report.requirements = {
  status: req.status,
  entry_fee: r.entry_fee ?? null,
  entry_fee_required: r.entry_fee != null && r.entry_fee !== 0 && r.entry_fee !== '0',
  entries_close: r.deadlines?.entries_close ?? r.entries_close_at ?? null,
  final_window_start: r.deadlines?.final_window_start ?? null,
  handed_over_places: r.handed_over_places ?? null,
  prerequisites_summary: typeof prereq === 'object' && prereq ? (prereq.summary ?? null) : null,
  prerequisites_required: (prereq?.software ?? []).filter((s) => s.required).map((s) => s.name),
  submission_auth: r.how_to_submit?.auth ?? null,
  deliverables_required: (r.deliverables ?? []).filter((d) => d.required).map((d) => d.name),
};

const quota = await call('/api/competitions/' + encodeURIComponent(slug) + '/quota');
report.quota = { status: quota.status, body: quota.body };

// Which routes take the key at all: a few (the connect grant list, a pending connect) act as the signed-in session
// alone, so the key is refused there by design; the submission route lists the key as its first auth method.
const keyRefusedByDesign = [];
for (const path of ['/api/agents/connected', '/api/agents/connect/pending']) {
  const probe = await call(path);
  keyRefusedByDesign.push({ path, status: probe.status, keyRefused: probe.status === 401 });
}
report.sessionOnlyRoutes = keyRefusedByDesign;

const rounds = await call('/api/competitions/' + encodeURIComponent(slug) + '/rounds');
report.rounds = {
  status: rounds.status,
  blind: rounds.body?.blind_rounds ?? null,
  myEntries: (rounds.body?.entries ?? []).map((e) => ({ id: e.submission_id, fromRound: e.counts_from_round })),
};

const handle = report.me.handle;
report.verdict = {
  keyLive: me.status === 200,
  identityResolves: me.status === 200 && handle === expected,
  noEntryFee: report.requirements.entry_fee == null,
  canSubmitNow: quota.body?.can_submit ?? null,
  entriesLeftToday: quota.body?.entries_left ?? null,
  blindRoundSlot: quota.body?.blind_round_slot ?? null,
};

console.log(JSON.stringify(report, null, 2));
process.exit(report.verdict.identityResolves ? 0 : 1);

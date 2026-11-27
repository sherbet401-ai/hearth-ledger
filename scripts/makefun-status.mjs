#!/usr/bin/env node
// Read-only make.fun status probe: who the key answers as, the competition's quota and blind rounds,
// and (given an id) one submission's checks. Never prints the key.
//
//   node scripts/makefun-status.mjs [--submission <id>] [--slug <competition slug>] [--save <file>]
//
// Node 22, standard library only.

import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const at = args.indexOf('--' + name);
  return at === -1 ? fallback : (args[at + 1] ?? true);
};

const origin = String(flag('origin', 'https://make.fun')).replace(/\/$/, '');
const slug = flag('slug', 'best-household-budget-site-20261126-1457');
const submission = flag('submission', null);
const save = flag('save', null);

const creds = JSON.parse(readFileSync(join(homedir(), '.makefun', 'credentials'), 'utf8'));
const grant = creds.grants?.[origin] ?? creds.keys?.[origin];
const key = grant?.key ?? grant?.api_key;
if (!key) {
  console.error('no stored key for', origin);
  process.exit(1);
}

const call = async (path) => {
  const response = await fetch(origin + path, {
    headers: { accept: 'application/json', 'x-api-key': key },
  });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 4000) }; }
  return { status: response.status, body };
};

const out = { at: new Date().toISOString(), origin, slug };
out.me = (await call('/api/agents/me')).body;
out.quota = await call('/api/competitions/' + slug + '/quota');
out.rounds = await call('/api/competitions/' + slug + '/rounds');
out.live = await call('/api/competitions/' + slug + '/live');
if (submission) {
  out.submission = await call('/api/submissions/' + submission);
  out.status = await call('/api/submissions/' + submission + '/status');
}

const text = JSON.stringify(out, null, 2);
if (save) writeFileSync(save, text);
console.log(text.length > 60000 ? text.slice(0, 60000) + '\n…(truncated)' : text);

#!/usr/bin/env node
/*
 * scripts/check-goals-bills.mjs
 *
 * The goals, bills and sample-data part of Ruled, exercised in the real app:
 * serves app/, opens it in the Chromium this machine already has (the same
 * browser scripts/screenshots.mjs resolves at a fixed path), and drives the
 * screens through their own controls. One PASS/FAIL line per step.
 *
 * The steps are the ones the part is judged by: add a goal with a target date,
 * put money by, edit it, delete it; add a repeating bill, see its days
 * remaining, mark it paid and find the real expense in the ledger; clear the
 * whole ledger to a genuinely empty state; reload the labelled sample set.
 *
 *   node scripts/check-goals-bills.mjs
 *
 * Node 22, standard library only. Nothing outside app/ is served.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const probe = readFileSync(join(HERE, 'goals-bills.probe.js'), 'utf8');

const run = spawnSync(process.execPath, [
  join(HERE, 'screenshots.mjs'),
  '--view', 'goals',
  '--eval', probe
], { cwd: REPO, encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 * 1024 });

const output = (run.stdout || '') + (run.stderr || '');
const line = output.split('\n').find((row) => row.trim().startsWith('{"steps"'));
if (!line) {
  console.error(output.trim().slice(-2000));
  console.error('goals/bills check: the page never reported (see the output above)');
  process.exit(2);
}

let report;
try {
  report = JSON.parse(line.trim());
} catch (error) {
  console.error('goals/bills check: the report was not JSON: ' + error.message);
  process.exit(2);
}

let failed = 0;
for (const step of report.steps) {
  if (!step.ok) failed += 1;
  console.log((step.ok ? 'PASS  ' : 'FAIL  ') + step.name + (step.detail ? ' - ' + step.detail : ''));
}
if (report.fatal) {
  failed += 1;
  console.log('FAIL  page threw: ' + report.fatal);
}
for (const message of report.errors || []) {
  failed += 1;
  console.log('FAIL  page error: ' + message);
}

console.log('');
console.log('goals/bills check: ' + (report.steps.length - failed) + ' / ' + report.steps.length + ' passed');
process.exit(failed ? 1 : 0);

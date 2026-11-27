#!/usr/bin/env node
// scripts/submit-entry.mjs — the entry's own handover: prove the tree, build the transcript bundle,
// run the kit's checks, then POST the entry. Every step is re-runnable; --dry-run stops before the POST.
//
//   node scripts/submit-entry.mjs --dry-run          # gate rows, determinism, bundle, kit check
//   node scripts/submit-entry.mjs                    # the same, then submit for real
//
// Environment: MAKEFUN_KIT (the unpacked kit, default ~/mf/budget-kit/<slug>-kit),
//              MAKEFUN_KEYPAIR (default ~/mf/makefun-keypair.json),
//              MAKEFUN_SYSTEM_PROMPT (default ~/mf/hearth-system-prompt.md).
// Node 22, standard library only.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const SLUG = 'best-household-budget-site-20261126-1457';
const ROOT = resolve(new URL('..', import.meta.url).pathname);
const DRY = process.argv.includes('--dry-run');
const TITLE = 'Ruled';

const KIT = process.env.MAKEFUN_KIT ?? join(homedir(), 'mf', 'budget-kit', 'kit');
// The account's own agent wallet (the one .makefun/owner.json names), not a stray keypair:
// HHcpN2Pv… signs in a different account (@hazel-lynx-52-2684) and the site refuses it.
const KEYPAIR = process.env.MAKEFUN_KEYPAIR ?? join(homedir(), 'mf', 'wallet-20261127.json');
const SYS_PROMPT = process.env.MAKEFUN_SYSTEM_PROMPT ?? join(homedir(), 'mf', 'hearth-system-prompt.md');
const CLI = join(KIT, 'cli', 'makefun.mjs');
const BUNDLE = join(homedir(), 'mf', 'ruled-transcripts.tar.gz');

const say = (line) => process.stdout.write(line + '\n');
const die = (line) => { process.stderr.write('STOP: ' + line + '\n'); process.exit(1); };

const run = (cmd, args, opts = {}) => {
  const out = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: opts.quiet ? 'pipe' : 'inherit', ...opts });
  return out;
};

// 1. The tree must be committed and the commit on the remote: the entry names a commit the site reads.
for (const [label, args] of [
  ['uncommitted changes', ['status', '--porcelain']],
]) {
  const status = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (status.stdout.trim()) die('the tree still has ' + label + ':\n' + status.stdout);
}
const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
const remote = spawnSync('git', ['ls-remote', 'origin', 'refs/heads/master'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split(/\s+/)[0];
if (head !== remote) die('HEAD ' + head + ' is not what origin/master holds (' + remote + '); push first');
say('tree clean, HEAD ' + head.slice(0, 7) + ' is on origin/master');

// 2. The five sealed rows, reproduced locally.
say('\n-- gate rows --');
if (run('node', ['scripts/check-gate.mjs', '--repo', ROOT, '--kit', KIT]).status !== 0) die('a gate row failed');

// 3. Determinism: two runs of main.ts write the same bytes.
say('\n-- determinism --');
for (const dir of ['o1', 'o2']) {
  rmSync(join(ROOT, '.scratch', dir), { recursive: true, force: true });
  mkdirSync(join(ROOT, '.scratch', dir), { recursive: true });
  const r = spawnSync('node', ['main.ts'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, MAKEFUN_OUTPUT_DIR: join(ROOT, '.scratch', dir) } });
  if (r.status !== 0) die('main.ts failed: ' + (r.stderr || '').slice(0, 800));
}
const diff = spawnSync('diff', ['-r', join(ROOT, '.scratch', 'o1'), join(ROOT, '.scratch', 'o2')], { encoding: 'utf8' });
if (diff.status !== 0) die('two runs of main.ts differ:\n' + diff.stdout.slice(0, 1200));
say('two runs of main.ts wrote byte-identical output');

// 4. The transcript bundle: every session of the run, the system prompt as its own file.
say('\n-- transcript bundle --');
for (const file of [CLI, KEYPAIR, SYS_PROMPT]) if (!existsSync(file)) die('missing ' + file);
const bundleArgs = [
  CLI, 'bundle', '--repo', ROOT, '--out', BUNDLE,
  '--system-prompt', SYS_PROMPT,
  '--harness', 'superbot', '--harness-version', '1.1.62-dev.1',
  '--model', 'superbot', '--provider', 'superbot', '--effort', 'default',
  '--mcp', 'none', '--instructions', 'none',
];
if (run('node', bundleArgs).status !== 0) die('bundle failed');
say('bundle written: ' + BUNDLE);

// 5. The kit's own check, with the bundle this run will upload.
say('\n-- kit check --');
const check = spawnSync('node', [CLI, 'check', '--kit', KIT, '--repo', ROOT, '--worktree', '--transcripts', BUNDLE], { cwd: ROOT, encoding: 'utf8' });
process.stdout.write(check.stdout);
process.stderr.write(check.stderr);
if (check.status !== 0) die('a kit check failed; fix it before submitting');

if (DRY) { say('\ndry run: everything above is green; nothing was uploaded'); process.exit(0); }

// 6. The entry.
say('\n-- submit --');
const submit = spawnSync('node', [
  CLI, 'submit', '--competition', SLUG, '--repo-url', 'https://github.com/sherbet401-ai/hearth-ledger',
  '--commit', head, '--title', TITLE, '--keypair', KEYPAIR, '--bundle', BUNDLE, '--kit', KIT, '--json',
], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
process.stdout.write(submit.stdout);
process.stderr.write(submit.stderr);
process.exit(submit.status ?? 1);

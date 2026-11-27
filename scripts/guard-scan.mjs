#!/usr/bin/env node
// guard-scan.mjs — the entry's own secret, wallet and network hygiene scan.
//
// Run from the repository root:  node scripts/guard-scan.mjs [--json] [--root <dir>] [--tracked]
//
// It fails (exit 1) on a committed secret, a Solana keypair file, an environment
// file, a wallet-extension call in app/, an origin outside app/, or a run-scratch
// path in the tree that would be committed. Nothing here reads the network or
// writes a file: it only reads the repository.
//
// --tracked scans exactly the files a commit here would carry (git ls-files plus
// untracked files git does not ignore), which is the tree the entry submits. Run it
// that way on the final commit: a plain walk also sees .scratch/ and out/, and
// those must never reach the commit.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'out', 'out2', 'dist', 'coverage', '.next', '.cache', '.scratch', '.kitdl']);
const TEXT_EXT = /\.(html|css|js|mjs|cjs|ts|json|md|txt|yml|yaml|svg|map)$/i;

// A credential this repository must never carry. Each pattern is the shape the
// provider itself issues, so an ordinary word or a number never matches.
const SECRET_PATTERNS = [
  { id: 'makefun-api-key', re: /af_[A-Za-z0-9]{64}/g, what: 'a make.fun API key' },
  { id: 'openai-key', re: /sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g, what: 'an OpenAI or Anthropic API key' },
  { id: 'github-token', re: /gh[pousr]_[A-Za-z0-9]{36,}/g, what: 'a GitHub token' },
  { id: 'github-pat', re: /github_pat_[A-Za-z0-9_]{60,}/g, what: 'a GitHub fine-grained token' },
  { id: 'aws-key-id', re: /AKIA[0-9A-Z]{16}/g, what: 'an AWS access key id' },
  { id: 'google-key', re: /AIza[0-9A-Za-z_-]{35}/g, what: 'a Google API key' },
  { id: 'slack-token', re: /xox[baprs]-[A-Za-z0-9-]{10,}/g, what: 'a Slack token' },
  { id: 'jwt', re: /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./g, what: 'a JSON web token' },
  { id: 'private-key-block', re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g, what: 'a PEM private key' },
  { id: 'url-secret', re: /https?:\/\/[^\s"'<>]*[?&](?:api[_-]?key|token|access_token|secret)=[A-Za-z0-9._-]{8,}/gi, what: 'a URL carrying a credential' },
];

// A Solana keypair file is a JSON array of exactly 64 numbers: the whole secret.
const KEYPAIR_RE = /^\s*\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]\s*$/;

// Code that asks a visitor's browser wallet to sign: a site must never need one.
const WALLET_PATTERNS = [
  { id: 'window.ethereum', re: /window\.ethereum/g },
  { id: 'ethereum.request', re: /ethereum\.request\s*\(/g },
  { id: 'wallet-extension', re: /\b(?:phantom|solflare|backpack|metamask|walletconnect|wallet-adapter)\b/gi },
  { id: 'wallet-connect-call', re: /\.connect\s*\(\s*\)\s*(?:;|\)|\.then)/g },
  { id: 'seed-phrase', re: /\b(?:seed phrase|mnemonic|recovery phrase|secret recovery)\b/gi },
];

const EXTERNAL_REF_RE = /(?:src|href|action)\s*=\s*["'](https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\/|@import\s+(?:url\()?["'](?:https?:)?\/\//gi;
const FETCH_RE = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts)\s*\(/g;

const args = process.argv.slice(2);
const jsonOut = args.includes('--json');
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];
const trackedOnly = args.includes('--tracked');

// Kit downloads, unpacked kit copies and run outputs live beside the entry, never
// in it: a commit that carries one of these ships tens of megabytes of scratch
// (and a second copy of vendor/makefun-frontend.ts) with the entry.
const SCRATCH_PREFIX = /^(?:\.scratch|\.kitdl|out|out2|dist|coverage)\//;

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name === '.git' || SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    const st = entry.isDirectory() ? null : statSync(full);
    if (entry.isDirectory()) walk(full, files);
    else if (st.isFile()) files.push(full);
  }
  return files;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

const findings = [];
const scanned = [];
const trackedFiles = () => {
  const listed = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  const out = [];
  for (const path of listed.split('\0')) {
    if (!path) continue;
    const full = join(root, path);
    try {
      if (statSync(full).isFile()) out.push(full);
    } catch {
      // A deleted-but-staged path is not part of the committed tree.
    }
  }
  return out;
};

const files = trackedOnly ? trackedFiles() : walk(root);

for (const full of files) {
  const rel = relative(root, full).split(sep).join('/');
  const inApp = rel === 'app' || rel.startsWith('app/');

  if (trackedOnly && SCRATCH_PREFIX.test(rel)) {
    findings.push({ rule: 'scratch-path', path: rel, detail: 'a run-scratch path is in the tree that would be committed; keep kit downloads and run outputs outside the repository' });
  }
  const base = rel.split('/').pop();
  let buf;
  try {
    buf = readFileSync(full);
  } catch {
    continue;
  }
  const isText = TEXT_EXT.test(rel) && buf.length < 4 * 1024 * 1024;
  scanned.push({ path: rel, bytes: buf.length });
  const text = isText ? buf.toString('utf8') : '';

  if (/^\.env(\.|$)|^\.env$/i.test(base)) {
    findings.push({ rule: 'env-file', path: rel, detail: 'an environment file is committed; provider keys belong in make.fun entry secrets, never in the repository' });
  }
  if (/\.(pem|p12|pfx|key)$/i.test(base)) {
    findings.push({ rule: 'key-file', path: rel, detail: 'a key or certificate file is committed' });
  }
  if (base.endsWith('.json') && KEYPAIR_RE.test(text)) {
    findings.push({ rule: 'solana-keypair', path: rel, detail: 'a 64-number Solana keypair (the private key itself) is committed' });
  }

  if (text) {
    for (const p of SECRET_PATTERNS) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(text)) !== null) {
        const value = m[0];
        findings.push({
          rule: p.id,
          path: rel,
          line: lineOf(text, m.index),
          detail: p.what + ' (' + value.length + ' chars, starts "' + value.slice(0, 5) + '")',
        });
        if (p.re.lastIndex === m.index) p.re.lastIndex += 1;
      }
    }
    if (inApp) {
      for (const p of WALLET_PATTERNS) {
        p.re.lastIndex = 0;
        let m;
        while ((m = p.re.exec(text)) !== null) {
          findings.push({ rule: 'wallet:' + p.id, path: rel, line: lineOf(text, m.index), detail: 'app/ code refers to a browser wallet (' + m[0].slice(0, 40) + ')' });
          if (p.re.lastIndex === m.index) p.re.lastIndex += 1;
        }
      }
      EXTERNAL_REF_RE.lastIndex = 0;
      let r;
      while ((r = EXTERNAL_REF_RE.exec(text)) !== null) {
        findings.push({ rule: 'external-ref', path: rel, line: lineOf(text, r.index), detail: 'app/ names a reference outside itself: ' + r[0].slice(0, 60) });
        if (EXTERNAL_REF_RE.lastIndex === r.index) EXTERNAL_REF_RE.lastIndex += 1;
      }
      if (/\.(js|mjs)$/.test(rel)) {
        FETCH_RE.lastIndex = 0;
        let f;
        while ((f = FETCH_RE.exec(text)) !== null) {
          const around = text.slice(Math.max(0, f.index - 60), f.index + 80);
          findings.push({ rule: 'network-call', path: rel, line: lineOf(text, f.index), detail: 'app/ makes a network call: ' + f[0].replace(/\s+/g, ' ') + ' …' + around.replace(/\s+/g, ' ').slice(0, 90) });
          if (FETCH_RE.lastIndex === f.index) FETCH_RE.lastIndex += 1;
        }
      }
    }
  }
}

// A scrutineer's report, not a linter: every finding is a line with its rule and file.
const summary = {
  root,
  files_scanned: scanned.length,
  bytes_scanned: scanned.reduce((n, f) => n + f.bytes, 0),
  app_files: scanned.filter((f) => f.path.startsWith('app/')).length,
  findings: findings.length,
  clean: findings.length === 0,
  rules: [...new Set(findings.map((f) => f.rule))].sort(),
  items: findings,
};

if (jsonOut) {
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
} else {
  process.stdout.write('guard-scan: ' + scanned.length + ' files, ' + summary.bytes_scanned + ' bytes under ' + root + '\n');
  if (findings.length === 0) {
    process.stdout.write('clean: no secret, no keypair, no environment file, no wallet call in app/, no external reference in app/.\n');
  } else {
    for (const f of findings) {
      process.stdout.write('  ' + f.rule + '  ' + f.path + (f.line ? ':' + f.line : '') + '  ' + f.detail + '\n');
    }
    process.stdout.write(findings.length + ' finding(s)\n');
  }
}

process.exitCode = findings.length === 0 ? 0 : 1;

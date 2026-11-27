#!/usr/bin/env node
// The gate's five rows, reproduced locally from the vendored library (the sealed scorer never runs these on your
// machine). Row for row: app_files, references, screenshots, dossier_matches and js_parses, plus the two house rules
// the rules state but no row names: main.ts is deterministic, and vendor/makefun-frontend.ts is the kit's copy.
//
//   node scripts/check-gate.mjs --repo . [--kit <unpacked kit>] [--json]
//
// Exit code 0 when every row passes, 1 when any row fails. Node 22, standard library only, no network.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const at = args.indexOf('--' + name);
  return at === -1 ? fallback : (args[at + 1] ?? true);
};
const repo = resolve(String(flag('repo', process.cwd())));
const kit = flag('kit', null);
const asJson = args.includes('--json');

const lib = await import(pathToFileURL(join(repo, 'vendor', 'makefun-frontend.ts')).href);
const {
  readAppTree, buildDossier, htmlFacts, cssReferences, sourceImports, dynamicImports,
  isLocalRef, cleanRef, resolveAppPath, pageBaseFrom, importMapOf, importMapMatch, isJavaScriptType,
  relTokens, isPathSpecifier,
} = lib;

const CAPS = { text_max_bytes: 163840, screenshots: { max: 4, max_bytes: 262144 }, app_max_files: 993, app_max_bytes: 16777216, app_path_max_bytes: 1000 };
const APP = join(repo, 'app');
const SHOTS = join(repo, 'screenshots');

const rows = [];
let totalsLine = null;
const row = (id, status, detail) => rows.push({ id, status, detail });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const walk = (dir, base = dir, out = []) => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const stats = lstatSync(full);
    out.push({ path: relative(base, full).split(sep).join('/'), full, stats });
    if (stats.isDirectory()) walk(full, base, out);
  }
  return out;
};

// ---------------------------------------------------------------- app_files

function checkAppFiles() {
  const problems = [];
  let tree;
  try {
    tree = readAppTree(APP, { app_max_files: CAPS.app_max_files, app_max_bytes: CAPS.app_max_bytes, app_path_max_bytes: CAPS.app_path_max_bytes });
  } catch (error) {
    row('app_files', 'fail', 'readAppTree refused app/: ' + (error?.message ?? error));
    return null;
  }
  const entries = walk(APP);
  for (const entry of entries) {
    const kind = entry.stats.isDirectory() ? 'dir' : entry.stats.isFile() ? 'file' : entry.stats.isSymbolicLink() ? 'symlink' : 'special';
    if (kind !== 'dir' && kind !== 'file') problems.push(kind + ' ' + entry.path);
    const bytes = Buffer.byteLength(entry.path, 'utf8');
    if (bytes > CAPS.app_path_max_bytes) problems.push('path ' + bytes + ' bytes: ' + entry.path);
  }
  const index = join(APP, 'index.html');
  if (!existsSync(index)) problems.push('app/index.html is missing');
  else {
    const st = lstatSync(index);
    if (!st.isFile()) problems.push('app/index.html is not a regular file');
    if (st.size > 1024 * 1024) problems.push('app/index.html is ' + st.size + ' bytes, over 1 MiB');
  }
  const detail = 'app/: ' + tree.count + ' entries (' + tree.files.length + ' files, ' + tree.directories.length +
    ' directories), ' + tree.totalBytes + ' bytes; index.html ' + (existsSync(index) ? statSync(index).size : 0) + ' bytes' +
    (problems.length ? '; ' + problems.join('; ') : '');
  row('app_files', problems.length ? 'fail' : 'pass', detail);
  return tree;
}

// ---------------------------------------------------------------- references

const CODE_EXT = new Set(['.js', '.mjs']);
const PAGE_EXT = new Set(['.html', '.htm']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.ico']);

function checkReferences(tree) {
  const files = new Set(tree.files.map((f) => f.path));
  const violations = [];
  const add = (where, what, why) => violations.push(where + ': ' + what + ' (' + why + ')');
  const bad = (where, ref, extra = '') => {
    if (!isLocalRef(ref)) return add(where, ref, 'not a path of this site' + (extra ? '; ' + extra : ''));
    const target = resolveAppPath(ref, where.split(':')[0]);
    if (target === null) return add(where, ref, 'names nothing inside app/');
    if (extra === 'prefix' && !tree.directories.includes(target.replace(/\/$/, ''))) {
      if (![...files].some((p) => p.startsWith(target))) add(where, ref, 'names no directory of app/');
      return;
    }
    if (!files.has(target)) add(where, ref, 'names no file of app/');
    return target;
  };
  const wantExt = (target, allowed, where, ref) => {
    if (target === undefined || target === null) return;
    if (!allowed.has(extname(target).toLowerCase())) add(where, ref, 'names a ' + (extname(target) || 'extensionless') + ' file where ' + [...allowed].join('/') + ' is required');
  };

  const pages = tree.files.filter((f) => PAGE_EXT.has(extname(f.path).toLowerCase()));
  const indexHtml = pages.find((f) => f.path === 'index.html');
  const indexFacts = indexHtml ? htmlFacts(readFileSync(join(APP, indexHtml.path), 'utf8')) : null;
  const pageMap = indexFacts ? importMapOf(indexFacts) : null;
  const map = pageMap && pageMap.map ? pageMap.map : null;

  for (const file of pages) {
    const where = file.path;
    const source = readFileSync(join(APP, where), 'utf8');
    const facts = htmlFacts(source);
    const base = pageBaseFrom(facts, where);
    if (facts.bases.length && !isLocalRef(facts.bases[0])) add(where, facts.bases[0], '<base href> is not a path of this site');

    for (const script of facts.scripts) {
      if (!script.src) continue;
      const type = script.type || 'text/javascript';
      if (!isJavaScriptType(type)) continue;
      wantExt(bad(where, script.src), CODE_EXT, where, script.src);
    }
    for (const link of facts.links) {
      const rels = relTokens(link.rel);
      const isSheet = rels.includes('stylesheet');
      const isModule = rels.includes('modulepreload');
      const preloads = rels.includes('preload') || rels.includes('prefetch');
      const as = link.as;
      if (isSheet) wantExt(bad(where, link.href), new Set(['.css']), where, link.href);
      else if (isModule) wantExt(bad(where, link.href), new Set(['.js', '.mjs', '.json', '.css']), where, link.href);
      else if (preloads && as && as !== 'image') {
        if (as === 'font' && /^data:/i.test(cleanRef(link.href))) continue;
        const target = bad(where, link.href);
        if (as === 'style') wantExt(target, new Set(['.css']), where, link.href);
        if (as === 'script') wantExt(target, new Set(['.js', '.mjs']), where, link.href);
      } else if (preloads || rels.some((r) => ['icon', 'apple-touch-icon', 'mask-icon', 'manifest', 'preconnect', 'dns-prefetch', 'prerender'].includes(r))) {
        if (!isLocalRef(link.href) && !/^data:/i.test(cleanRef(link.href))) add(where, link.href, 'link target is over the network');
      }
    }
    for (const resource of facts.resources) {
      const ref = cleanRef(resource.src);
      if (resource.tag === 'iframe') {
        if (ref === 'about:blank') continue;
        if (!isLocalRef(ref)) { add(where, ref, '<iframe src> is not a path of this site'); continue; }
        const target = bad(where, ref);
        if (target) {
          const ext = extname(target).toLowerCase();
          if (!(PAGE_EXT.has(ext) || ext === '.svg' || IMAGE_EXT.has(ext))) add(where, ref, '<iframe src> names ' + (ext || 'no') + ' file');
        }
        continue;
      }
      if (!isLocalRef(ref) && !/^data:/i.test(ref)) add(where, ref, '<' + resource.tag + ' src> is over the network');
    }
    for (const block of facts.importMaps) {
      if (block.error) { add(where, '<script type=importmap>', 'is not JSON: ' + block.error); continue; }
      const value = block.value;
      const checkMap = (entries, scope) => {
        if (!entries || typeof entries !== 'object') return;
        for (const [name, address] of Object.entries(entries)) {
          if (address === null) continue;
          if (typeof address !== 'string') continue;
          const prefix = address.endsWith('/');
          const target = bad(where, address, prefix ? 'prefix' : '');
          if (prefix) continue;
          if (target) wantExt(target, new Set(['.js', '.mjs', '.json', '.css']), where, address);
        }
      };
      if (value && typeof value === 'object') {
        checkMap(value.imports, 'imports');
        for (const scoped of Object.values(value.scopes ?? {})) checkMap(scoped, 'scopes');
      }
    }
    for (const style of facts.styles) checkCss(style, where + ' <style>');
    // Tags the library's facts leave out: object, embed, meta refresh, legacy backgrounds, srcset, poster, style attributes.
    for (const match of source.matchAll(/<(?:object|embed)\b[^>]*?\b(?:data|src)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const ref = cleanRef(match[2] ?? match[3] ?? match[4] ?? '');
      if (!isLocalRef(ref)) add(where, ref, match[0].toLowerCase().startsWith('<object') ? '<object data> is over the network' : '<embed src> is over the network');
      else bad(where, ref);
    }
    for (const match of source.matchAll(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const content = (match[2] ?? match[3] ?? match[4] ?? '').trim();
      const url = /url\s*=\s*(.+)$/i.exec(content);
      if (!url) continue;
      const ref = cleanRef(url[1].replace(/^['"]|['"]$/g, ''));
      if (ref && ref !== 'about:blank' && !isLocalRef(ref)) add(where, ref, '<meta refresh> is over the network');
    }
    for (const match of source.matchAll(/\bbackground\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const ref = cleanRef(match[2] ?? match[3] ?? match[4] ?? '');
      if (ref && !isLocalRef(ref) && !/^data:/i.test(ref)) add(where, ref, 'background attribute is over the network');
    }
    for (const match of source.matchAll(/\b(?:srcset|poster)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
      const value = match[2] ?? match[3] ?? '';
      for (const candidate of value.split(',')) {
        const ref = cleanRef(candidate.trim().split(/\s+/)[0] ?? '');
        if (!ref) continue;
        if (!isLocalRef(ref) && !/^data:/i.test(ref)) add(where, ref, match[0].split('=')[0] + ' is over the network');
      }
    }
    for (const match of source.matchAll(/\bstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
      for (const ref of cssList(match[2] ?? match[3] ?? '')) {
        const clean = cleanRef(ref);
        if (!isLocalRef(clean) && !/^data:/i.test(clean)) add(where, clean, 'style attribute url() is over the network');
      }
    }
  }

  const scripts = tree.files.filter((f) => CODE_EXT.has(extname(f.path).toLowerCase()));
  for (const file of scripts) {
    const source = readFileSync(join(APP, file.path), 'utf8');
    for (const specifier of sourceImports(source)) checkModule(specifier, file.path, 'import');
    for (const specifier of dynamicImports(source)) {
      if (specifier !== null) checkModule(specifier, file.path, 'import()');
    }
  }

  const sheets = tree.files.filter((f) => extname(f.path).toLowerCase() === '.css');
  for (const file of sheets) checkCss(readFileSync(join(APP, file.path), 'utf8'), file.path);

  function checkModule(specifier, where, how) {
    const clean = cleanRef(specifier);
    if (isPathSpecifier(clean)) {
      const target = bad(where, clean, how);
      if (target) wantExt(target, new Set(['.js', '.mjs', '.json', '.css']), where, clean);
      return;
    }
    const mapped = map ? importMapMatch(map, clean, where) : null;
    if (!mapped || !mapped.found || mapped.value === null) {
      add(where, clean, 'bare specifier ' + how + ' no import map entry names');
      return;
    }
    const target = isLocalRef(mapped.value) ? bad(where, mapped.value) : null;
    if (!target) add(where, mapped.value, 'import map value is not a file of app/');
  }

  function checkCss(css, where) {
    for (const ref of cssReferences(css)) {
      const clean = cleanRef(ref.ref ?? ref.value ?? ref.url ?? '');
      if (!clean) continue;
      if (ref.kind === 'import') {
        const target = bad(where, clean);
        if (target) wantExt(target, new Set(['.css']), where, clean);
      } else if (ref.kind === 'font') {
        if (!isLocalRef(clean) && !/^data:/i.test(clean)) add(where, clean, '@font-face url() is over the network');
      } else if (!isLocalRef(clean) && !/^data:/i.test(clean)) {
        add(where, clean, 'url() is over the network');
      }
    }
  }

  function cssList(text) {
    return [...text.matchAll(/url\(\s*("([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)].map((m) => (m[2] ?? m[3] ?? m[4] ?? '').trim());
  }

  const detail = violations.length
    ? violations.length + ' reference(s) refused: ' + violations.slice(0, 12).join(' | ') + (violations.length > 12 ? ' | ...' : '')
    : pages.length + ' page(s), ' + scripts.length + ' script(s), ' + sheets.length + ' stylesheet(s): every reference is a path inside app/';
  row('references', violations.length ? 'fail' : 'pass', detail);
  return violations;
}

// ---------------------------------------------------------------- screenshots

function pngSize(bytes) {
  if (bytes.length < 33) return null;
  if (bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  const iend = bytes.length >= 12 && bytes.subarray(bytes.length - 8, bytes.length - 4).toString('latin1') === 'IEND';
  if (bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return { whole: false };
  return { whole: iend, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), kind: 'png' };
}

function jpegSize(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const whole = bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) { at += 1; continue; }
    const marker = bytes[at + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { whole, height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7), kind: 'jpeg' };
    }
    at += 2 + length;
  }
  return { whole, width: 0, height: 0, kind: 'jpeg' };
}

function checkScreenshots() {
  if (!existsSync(SHOTS)) { row('screenshots', 'fail', 'screenshots/ is missing'); return; }
  const problems = [];
  const shots = walk(SHOTS).filter((e) => e.stats.isFile() && !e.path.split('/').pop().startsWith('.'));
  if (shots.length === 0) { row('screenshots', 'fail', 'screenshots/ holds no image (3 to 4 are required, the first by name the cover)'); return; }
  if (shots.length < 3 || shots.length > 4) problems.push(shots.length + ' images, 3 to 4 required');
  let phone = 0;
  for (const shot of shots) {
    const name = shot.path;
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(name.split('/').pop()) || name.startsWith('.') || name.startsWith('-')) problems.push('name ' + name);
    if (shot.stats.size > 262144) problems.push(name + ' is ' + shot.stats.size + ' bytes, over 256 KiB');
    const bytes = readFileSync(shot.full);
    const size = pngSize(bytes) ?? jpegSize(bytes);
    if (!size) { problems.push(name + ' is neither a PNG nor a JPEG'); continue; }
    if (!size.whole) problems.push(name + ' is not a whole ' + size.kind);
    const long = Math.max(size.width, size.height);
    const short = Math.min(size.width, size.height);
    if (long > 1280) problems.push(name + ' long side ' + long + ' > 1280');
    if (short < 360) problems.push(name + ' short side ' + short + ' < 360');
    if (size.height > size.width) phone += 1;
  }
  const names = shots.map((s) => s.path).join(', ');
  row('screenshots', problems.length ? 'fail' : 'pass',
    shots.length + ' image(s): ' + names + (phone ? '; ' + phone + ' portrait (phone-size)' : '') + (problems.length ? '; ' + problems.join('; ') : ''));
  return shots;
}

// ---------------------------------------------------------------- dossier + determinism

function runMain(target) {
  const result = spawnSync(process.execPath, ['main.ts'], {
    cwd: repo,
    env: { ...process.env, MAKEFUN_OUTPUT_DIR: target },
    encoding: 'utf8',
    timeout: 120000,
  });
  return result;
}

function treeDigest(dir) {
  const lines = [];
  for (const entry of walk(dir)) {
    if (entry.stats.isDirectory()) { lines.push('d ' + entry.path); continue; }
    lines.push('f ' + entry.path + ' ' + entry.stats.size + ' ' + sha256(readFileSync(entry.full)));
  }
  return lines;
}

function checkDossier() {
  const base = mkdtempSync(join(tmpdir(), 'gate-'));
  const first = join(base, 'out1');
  const second = join(base, 'out2');
  try {
    for (const target of [first, second]) {
      mkdirSync(target, { recursive: true });
      const run = runMain(target);
      if (run.status !== 0) {
        row('dossier_matches', 'fail', 'node main.ts failed (exit ' + run.status + '):\n' + (run.stderr || run.stdout || '').slice(-2000));
        return;
      }
    }
    const dossierPath = join(first, 'dossier.json');
    if (!existsSync(dossierPath)) { row('dossier_matches', 'fail', 'main.ts wrote no dossier.json'); return; }
    const written = readFileSync(dossierPath);
    const expected = buildDossier(first, CAPS);
    const sizeNote = written.length + ' bytes' + (written.length > 1.5 * 1024 * 1024 ? ', over 1.5 MiB' : '');
    if (!written.equals(Buffer.from(expected))) {
      const a = written.toString('utf8');
      const b = Buffer.from(expected).toString('utf8');
      let at = 0;
      while (at < a.length && at < b.length && a[at] === b[at]) at += 1;
      row('dossier_matches', 'fail', 'dossier.json is not byte for byte what buildDossier writes; first difference at ' + at +
        ':\n  wrote: ' + JSON.stringify(a.slice(at, at + 120)) + '\n  library: ' + JSON.stringify(b.slice(at, at + 120)));
      return;
    }
    const one = treeDigest(first);
    const two = treeDigest(second);
    if (one.length !== two.length || one.some((line, i) => line !== two[i])) {
      const diff = one.findIndex((line, i) => line !== two[i]);
      row('dossier_matches', 'fail', 'two runs of main.ts wrote different bytes; first differing entry: ' + one[diff] + ' vs ' + two[diff]);
      return;
    }
    try {
      const parsed = JSON.parse(Buffer.from(written).toString('utf8'));
      totalsLine = (String(parsed.text ?? '').match(/^Totals:.*$/m) ?? [null])[0];
    } catch { totalsLine = null; }
    row('dossier_matches', 'pass', 'dossier.json ' + sizeNote + ', byte for byte what buildDossier writes; two runs identical (' + one.length + ' entries, ' + sha256(one.join('\n')) + ')');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- js_parses

function parses(source, kind) {
  const dir = mkdtempSync(join(tmpdir(), 'parse-'));
  const file = join(dir, kind === 'module' ? 'x.mjs' : 'x.js');
  try {
    writeFileSync(file, source);
    const run = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    return run.status === 0 ? null : (run.stderr || '').trim().split('\n').slice(0, 4).join(' | ');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function checkParses(tree) {
  const bad = [];
  for (const file of tree.files) {
    if (file.cls !== 'source' || !CODE_EXT.has(extname(file.path).toLowerCase())) continue;
    const source = readFileSync(join(APP, file.path), 'utf8');
    const asModule = parses(source, 'module');
    const asScript = parses(source, 'script');
    if (asModule && asScript) bad.push(file.path + ': ' + (asModule || asScript));
  }
  const index = tree.files.find((f) => f.path === 'index.html');
  if (index) {
    const facts = htmlFacts(readFileSync(join(APP, index.path), 'utf8'));
    for (const script of facts.scripts) {
      if (script.src || !script.text.trim()) continue;
      const isModule = script.type === 'module';
      const error = parses(script.text, isModule ? 'module' : 'script');
      if (error) bad.push('index.html inline ' + (isModule ? 'module' : 'script') + ': ' + error);
    }
  }
  row('js_parses', bad.length ? 'fail' : 'pass', bad.length ? bad.join(' ; ') : 'every source script and inline script parses');
}

// ---------------------------------------------------------------- vendor identity

function checkVendor() {
  const vendored = join(repo, 'vendor', 'makefun-frontend.ts');
  if (!existsSync(vendored)) { row('vendor_unchanged', 'fail', 'vendor/makefun-frontend.ts is missing'); return; }
  if (!kit) { row('vendor_unchanged', 'skip', 'no --kit given'); return; }
  const original = join(resolve(String(kit)), 'starter', 'vendor', 'makefun-frontend.ts');
  if (!existsSync(original)) { row('vendor_unchanged', 'skip', 'the kit at ' + kit + ' has no starter/vendor/makefun-frontend.ts'); return; }
  const a = sha256(readFileSync(vendored));
  const b = sha256(readFileSync(original));
  row('vendor_unchanged', a === b ? 'pass' : 'fail', a === b ? 'vendor/makefun-frontend.ts is the kit copy byte for byte (' + a + ')' : 'vendor copy ' + a + ' differs from the kit ' + b);
}

// ---------------------------------------------------------------- secrets

const SECRET_PATTERNS = [
  [/sk-[A-Za-z0-9]{20,}/, 'an sk- provider key'],
  [/sk-proj-[A-Za-z0-9_-]{20,}/, 'an OpenAI project key'],
  [/AKIA[0-9A-Z]{16}/, 'an AWS access key id'],
  [/AIza[0-9A-Za-z_-]{35}/, 'a Google API key'],
  [/gh[pousr]_[A-Za-z0-9]{36,}/, 'a GitHub token'],
  [/github_pat_[A-Za-z0-9_]{40,}/, 'a GitHub fine-grained token'],
  [/xox[abposr]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/, 'a private key'],
];

function checkSecrets() {
  const found = [];
  const skipDirs = new Set(['.git', 'node_modules', 'out', '.scratch']);
  const considered = [];
  for (const entry of walk(repo)) {
    if (entry.stats.isDirectory()) continue;
    const rel = entry.path;
    if (rel.split('/').some((part) => skipDirs.has(part))) continue;
    if (/^(?:.*\/)?(?:\.env(?:\..*)?|credentials|id_[a-z0-9]+)$/i.test(rel) && !rel.endsWith('.example')) {
      found.push(rel + ' is a credentials-shaped file');
      continue;
    }
    if (entry.stats.size > 2 * 1024 * 1024) continue;
    if (/\.(png|jpe?g|webp|gif|ico|woff2?|ttf|otf|zip|gz|tar)$/i.test(rel)) continue;
    considered.push(rel);
    const text = readFileSync(entry.full, 'utf8');
    text.split('\n').forEach((line, i) => {
      for (const [pattern, label] of SECRET_PATTERNS) {
        if (pattern.test(line)) found.push(rel + ':' + (i + 1) + ' looks like ' + label);
      }
    });
  }
  row('no_secrets', found.length ? 'fail' : 'pass', found.length ? found.join('; ') : considered.length + ' text files scanned, no provider key or private key found');
}

// ---------------------------------------------------------------- runtime network use

function checkRuntimeNetwork(tree) {
  const hits = [];
  for (const file of tree.files) {
    if (!CODE_EXT.has(extname(file.path).toLowerCase()) && extname(file.path).toLowerCase() !== '.css') continue;
    const source = readFileSync(join(APP, file.path), 'utf8');
    for (const pattern of [/\bfetch\s*\(/, /XMLHttpRequest/, /\bWebSocket\s*\(/, /EventSource\s*\(/, /sendBeacon/]) {
      const match = pattern.exec(source);
      if (match) hits.push(file.path + ': ' + match[0]);
    }
  }
  row('no_runtime_network', hits.length ? 'fail' : 'pass', hits.length ? 'code that could reach the network: ' + hits.join('; ') : 'no fetch, XHR, WebSocket, EventSource or sendBeacon in app/');
}

// ---------------------------------------------------------------- main

const tree = checkAppFiles();
if (tree) {
  checkReferences(tree);
  checkParses(tree);
  checkRuntimeNetwork(tree);
  checkScreenshots();
  checkDossier();
} else {
  row('references', 'skip', 'app/ could not be read');
  row('screenshots', 'skip', 'app/ could not be read');
  row('dossier_matches', 'skip', 'app/ could not be read');
  row('js_parses', 'skip', 'app/ could not be read');
  row('no_runtime_network', 'skip', 'app/ could not be read');
}
checkVendor();
checkSecrets();

const failures = rows.filter((r) => r.status === 'fail');
if (asJson) {
  console.log(JSON.stringify({ repo, rows, totals: totalsLine }, null, 2));
} else {
  for (const r of rows) console.log(r.status.toUpperCase().padEnd(5) + ' ' + r.id.padEnd(19) + ' ' + r.detail);
  if (totalsLine) console.log('\n' + totalsLine);
  const counts = rows.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
  console.log('\n' + (counts.pass ?? 0) + ' passed, ' + (counts.fail ?? 0) + ' failed, ' + (counts.skip ?? 0) + ' skipped');
}
process.exit(failures.length ? 1 : 0);

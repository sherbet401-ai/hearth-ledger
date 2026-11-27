#!/usr/bin/env node
// scripts/a11y-smoke.mjs — axe-core over the shell's own screens at desktop and
// phone width. Reads axe from --axe (default /tmp/axe.min.js).
import { spawn } from 'node:child_process';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'app');
const axeSrc = await readFile(process.argv[2] || '/tmp/axe.min.js', 'utf8');
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let PORT = 0;
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(APP, rel);
  readFile(file).then((b) => { res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(b); }, () => res.writeHead(404).end());
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
PORT = server.address().port;
const DEBUG = 9700 + Math.floor(Math.random() * 90);
const profile = await mkdtemp(path.join(tmpdir(), 'ruled-axe-'));
const chrome = spawn('/usr/lib/chromium/chromium', ['--headless=new', '--remote-debugging-port=' + DEBUG, '--user-data-dir=' + profile, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const waitFor = async (fn, ms = 15000) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t0 > ms) return null; await sleep(150); } };
await waitFor(async () => (await fetch('http://127.0.0.1:' + DEBUG + '/json/version')).ok);
const target = await (await fetch('http://127.0.0.1:' + DEBUG + '/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
let id = 0; const pending = new Map();
ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
const send = (method, params = {}) => { const n = ++id; ws.send(JSON.stringify({ id: n, method, params })); return new Promise((resolve, reject) => pending.set(n, { resolve, reject })); };
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html#/overview' });
await sleep(1500);
await evaluate(axeSrc + ';void 0');
const routes = ['overview', 'transactions', 'budgets', 'goals', 'bills', 'data'];
const out = { desktop: {}, phone: {} };
for (const width of [1280, 390]) {
  const key = width === 390 ? 'phone' : 'desktop';
  await send('Emulation.setDeviceMetricsOverride', { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width === 390 });
  for (const route of routes) {
    await evaluate('location.hash = "#/' + route + '"');
    await sleep(600);
    const res = await evaluate('axe.run(document, { runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa"] } }).then(r => r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help })))');
    out[key][route] = res;
  }
}
console.log(JSON.stringify(out, null, 1));
chrome.kill('SIGKILL'); server.close(); process.exit(0);

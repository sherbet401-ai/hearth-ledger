#!/usr/bin/env node
// scripts/shots.mjs — the entry's screenshots, taken from the site's own code.
//
// Node 22, standard library only. It serves app/ over loopback, drives the
// Chromium already installed on this machine at a fixed path through the
// DevTools protocol, and saves what the page renders. No npm, no screenshot
// service, no image editing.
//
//   node scripts/shots.mjs            # write screenshots/1..4
//   node scripts/shots.mjs --keep     # leave the browser up (debugging)

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BROWSER = '/usr/bin/chromium';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'app');
const OUT = path.join(ROOT, 'screenshots');
const PORT = 8099;
const DEBUG_PORT = 9333;

const FRAMES = [
  { file: '1-overview.jpg', hash: '#/overview', width: 1280, height: 1000, mobile: false, settle: 500 },
  { file: '2-transactions.jpg', hash: '#/transactions', width: 1280, height: 1000, mobile: false, settle: 400, scroll: 320 },
  { file: '3-budgets.jpg', hash: '#/budgets', width: 1280, height: 1000, mobile: false, settle: 400, scroll: 170 },
  { file: '4-overview-phone.jpg', hash: '#/overview', width: 390, height: 844, mobile: true, settle: 500 }
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2'
};

const serve = () => new Promise((resolve) => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let file = path.join(APP, decodeURIComponent(url.pathname));
    if (url.pathname === '/' || url.pathname === '') file = path.join(APP, 'index.html');
    if (!file.startsWith(APP)) { res.writeHead(403).end(); return; }
    readFile(file).then((body) => {
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    }, () => { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); });
  });
  server.listen(PORT, '127.0.0.1', () => resolve(server));
});

const waitFor = async (fn, timeoutMs = 15000) => {
  const started = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* keep waiting */ }
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 120));
  }
};

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = new Map(); }
  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    const cdp = new Cdp(ws);
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && cdp.pending.has(msg.id)) {
        const { resolve, reject } = cdp.pending.get(msg.id);
        cdp.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method && cdp.events.has(msg.method)) {
        cdp.events.get(msg.method).forEach((fn) => fn(msg.params));
      }
    });
    return cdp;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  once(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no ' + method)), timeoutMs);
      const handler = (params) => { clearTimeout(timer); this.events.get(method).delete(handler); resolve(params); };
      if (!this.events.has(method)) this.events.set(method, new Set());
      this.events.get(method).add(handler);
    });
  }
  close() { try { this.ws.close(); } catch { /* already gone */ } }
}

const main = async () => {
  await mkdir(OUT, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), 'hearth-shots-'));
  const server = await serve();

  const chrome = spawn(BROWSER, [
    '--headless=new',
    '--remote-debugging-port=' + DEBUG_PORT,
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--hide-scrollbars',
    '--disable-lcd-text',
    '--force-device-scale-factor=1',
    '--font-render-hinting=none',
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    const version = await waitFor(async () => {
      const res = await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/version');
      return res.ok ? res.json() : null;
    });

    for (const frame of FRAMES) {
      const target = await (await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/new?about:blank', { method: 'PUT' })).json();
      const cdp = await Cdp.open(target.webSocketDebuggerUrl);
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: frame.width, height: frame.height, deviceScaleFactor: 1, mobile: frame.mobile
      });
      if (frame.mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

      const loaded = cdp.once('Page.loadEventFired');
      await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' + frame.hash });
      await loaded;

      // Wait for the shell to finish its first render (the month label is set
      // by app.js once the store is loaded and the sample month is in place).
      await waitFor(async () => {
        const { result } = await cdp.send('Runtime.evaluate', {
          expression: "document.getElementById('month-name').textContent !== '—' && !!document.querySelector('main h1')",
          returnByValue: true
        });
        return result.value === true;
      });
      if (frame.scroll) {
        await cdp.send('Runtime.evaluate', { expression: 'window.scrollTo(0, ' + frame.scroll + ')', returnByValue: true });
      }
      if (frame.script) {
        await cdp.send('Runtime.evaluate', { expression: frame.script, awaitPromise: true, returnByValue: true });
      }
      await new Promise((r) => setTimeout(r, frame.settle));

      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: false });
      const bytes = Buffer.from(shot.data, 'base64');
      await writeFile(path.join(OUT, frame.file), bytes);
      console.log('wrote', frame.file, (bytes.length / 1024).toFixed(1) + ' kB', frame.width + 'x' + frame.height);
      cdp.close();
      await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/close/' + target.id);
    }
    console.log('browser', version.Browser);
  } finally {
    server.close();
    chrome.kill('SIGTERM');
    await new Promise((r) => { chrome.on('exit', r); setTimeout(r, 1500); });
    for (let i = 0; i < 3; i++) {
      try { await rm(profile, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 300)); }
    }
  }
};

main().catch((err) => { console.error('shots failed:', err.message); process.exit(1); });

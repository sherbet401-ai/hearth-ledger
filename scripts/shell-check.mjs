#!/usr/bin/env node
// scripts/shell-check.mjs — the shell's own check: boot the app in headless
// Chromium at desktop and phone width, record console errors, page exceptions,
// failed requests and any request to another origin, then walk every route and
// report what the shell painted. Node 22 stdlib only.
//
//   node scripts/shell-check.mjs [--app app] [--json out.json]

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BROWSER = '/usr/lib/chromium/chromium';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const APP = path.resolve(ROOT, argOf('--app', 'app'));
const JSON_OUT = argOf('--json', '');
const SHOT_DIR = argOf('--shot', '');
let PORT = 0;
const DEBUG = 9000 + Math.floor(Math.random() * 800);
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
const ROUTES = ['overview', 'transactions', 'budgets', 'goals', 'bills', 'data'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const serve = () => new Promise((resolve, reject) => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.join(APP, rel);
    if (!file.startsWith(APP)) { res.writeHead(403).end(); return; }
    readFile(file).then((body) => {
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    }, () => { res.writeHead(404).end('not found'); });
  });
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
});

const waitFor = async (fn, ms = 12000) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > ms) return null;
    await sleep(100);
  }
};

const main = async () => {
  const server = await serve();
  const profile = await mkdtemp(path.join(tmpdir(), 'ruled-shell-'));
  const chrome = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=' + DEBUG,
    '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  const report = { consoleErrors: [], pageErrors: [], failedRequests: [], crossOrigin: [], routes: {}, widths: {} };
  try {
    await waitFor(async () => (await fetch('http://127.0.0.1:' + DEBUG + '/json/version')).ok, 15000);
    const target = await (await fetch('http://127.0.0.1:' + DEBUG + '/json/new?about:blank', { method: 'PUT' })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    let id = 0;
    const pending = new Map();
    const handlers = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      } else if (msg.method) {
        (handlers.get(msg.method) || []).forEach((fn) => fn(msg.params));
      }
    });
    const send = (method, params = {}) => {
      const nid = ++id;
      ws.send(JSON.stringify({ id: nid, method, params }));
      return new Promise((resolve, reject) => pending.set(nid, { resolve, reject }));
    };
    const on = (method, fn) => { if (!handlers.has(method)) handlers.set(method, []); handlers.get(method).push(fn); };
    const evaluate = async (expression, awaitPromise = false) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
      if (exceptionDetails) throw new Error(exceptionDetails.text + ' ' + ((exceptionDetails.exception && exceptionDetails.exception.description) || ''));
      return result.value;
    };

    on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error' || p.type === 'assert') {
        report.consoleErrors.push(p.args.map((a) => a.value || a.description || a.type).join(' '));
      }
    });
    on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails;
      report.pageErrors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
    });
    on('Network.requestWillBeSent', (p) => {
      try {
        const u = new URL(p.request.url);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          if (u.hostname !== '127.0.0.1') report.crossOrigin.push(p.request.url);
        }
      } catch {}
    });
    on('Network.loadingFailed', (p) => { if (!p.canceled) report.failedRequests.push(p.errorText + ' ' + (p.type || '')); });
    on('Page.javascriptDialogOpening', () => send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}));

    const walk = async (width, height, label) => {
      report.widths[label] = { width, height, routes: {} };
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width < 500 ? 3 : 1, mobile: width < 500 });
      await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html#/overview' });
      await sleep(1200);
      for (const route of ROUTES) {
        await evaluate('location.hash = ' + JSON.stringify('#/' + route));
        await sleep(700);
        const info = await evaluate(`(() => {
          const main = document.getElementById('main');
          const slots = [...document.querySelectorAll('[data-mount]')].map((n) => n.getAttribute('data-mount'));
          return {
            text: main ? main.innerText.trim().slice(0, 160) : null,
            textLength: main ? main.innerText.trim().length : 0,
            headings: main ? [...main.querySelectorAll('h1,h2')].map((h) => h.textContent.trim()).slice(0, 6) : [],
            svgs: main ? main.querySelectorAll('svg').length : 0,
            slots,
            scrollWidth: document.documentElement.scrollWidth,
            booted: document.getElementById('app') ? document.getElementById('app').getAttribute('data-booted') : null
          };
        })()`);
        report.widths[label].routes[route] = info;
      }
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    const shoot = async (name) => {
      if (!SHOT_DIR) return;
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await (await import('node:fs/promises')).writeFile(path.join(SHOT_DIR, name + '.png'), Buffer.from(data, 'base64'));
    };
    await walk(1280, 900, 'desktop');
    await shoot('desktop-overview');
    await walk(390, 844, 'phone');
    await shoot('phone-data');
    // every width the brief names, 360 through 1440, on every route
    report.sweep = {};
    for (const width of [360, 414, 600, 768, 1024, 1440]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html#/overview' });
      await sleep(700);
      report.sweep[width] = {};
      for (const route of ROUTES) {
        await evaluate('location.hash = ' + JSON.stringify('#/' + route));
        await sleep(350);
        report.sweep[width][route] = await evaluate('({ scroll: document.documentElement.scrollWidth, view: window.innerWidth, over: Array.from(document.querySelectorAll("#main *")).filter(n => n.getBoundingClientRect().right > window.innerWidth + 1.5).length })');
      }
    }
    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    server.close();
  }
  const text = JSON.stringify(report, null, 2);
  if (JSON_OUT) await writeFile(JSON_OUT, text);
  console.log(text);
};

main().catch((err) => { console.error('shell-check crashed:', err && err.stack || err); process.exit(1); });

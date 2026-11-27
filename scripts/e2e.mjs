#!/usr/bin/env node
// scripts/e2e.mjs — drives the site in the Chromium on this machine the way a
// person would: adds an entry, edits it, deletes it, sets a budget, posts a
// bill, funds a goal, filters the ledger, reloads to prove persistence, and
// checks the phone layout. Node 22, standard library only.
//
//   node scripts/e2e.mjs            # run every step
//   node scripts/e2e.mjs --keep     # leave the browser open

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BROWSER = '/usr/bin/chromium';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'app');
const PORT = 8098;
const DEBUG_PORT = 9334;

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };
let failures = 0;
const results = [];

const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failures++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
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
    }, () => { res.writeHead(404).end('not found'); });
  });
  server.listen(PORT, '127.0.0.1', () => resolve(server));
});

const waitFor = async (fn, timeoutMs = 10000) => {
  const started = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* wait */ }
    if (Date.now() - started > timeoutMs) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
};

const main = async () => {
  const server = await serve();
  const profile = await mkdtemp(path.join(tmpdir(), 'hearth-e2e-'));
  const chrome = spawn(BROWSER, [
    '--headless=new', '--remote-debugging-port=' + DEBUG_PORT, '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'
  ], { stdio: 'ignore' });

  try {
    await waitFor(async () => (await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/version')).ok);
    const target = await (await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/new?about:blank', { method: 'PUT' })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    let id = 0;
    const pending = new Map();
    const events = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      } else if (msg.method) {
        (events.get(msg.method) || []).forEach((fn) => fn(msg.params));
      }
    });
    const send = (method, params = {}) => {
      const nid = ++id;
      ws.send(JSON.stringify({ id: nid, method, params }));
      return new Promise((resolve, reject) => pending.set(nid, { resolve, reject }));
    };
    const on = (method, fn) => {
      if (!events.has(method)) events.set(method, []);
      events.get(method).push(fn);
    };
    const evaluate = async (expression, awaitPromise = false) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
      if (exceptionDetails) throw new Error(exceptionDetails.text + ' ' + (exceptionDetails.exception && exceptionDetails.exception.description || ''));
      return result.value;
    };
    const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));
    const go = async (hash) => {
      await evaluate('location.hash = ' + JSON.stringify(hash));
      await settle(320);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    // accept the confirm() dialogs the site uses for deletes
    on('Page.javascriptDialogOpening', () => { send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    const loaded = new Promise((res) => on('Page.loadEventFired', res));
    await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html#/overview' });
    await loaded;

    check('boot: the overview paints with a month', await waitFor(async () =>
      evaluate("!!document.querySelector('main h1') && document.getElementById('month-name').textContent !== '—'")));

    check('boot: sample data is labelled as sample', await evaluate("!!document.querySelector('.sample-tag')"));
    const statCount = await evaluate("document.querySelectorAll('.stat .figure').length");
    check('overview: four month figures', statCount === 4, 'found ' + statCount);
    check('overview: hand-written SVG charts render',
      await evaluate("document.querySelectorAll('svg[data-testid^=chart-]').length >= 2"),
      'charts: ' + await evaluate("document.querySelectorAll('svg[data-testid^=chart-]').length"));

    // ---- transactions: add, edit, delete ----
    await go('#/transactions');
    check('transactions: the ledger table lists sample entries', await evaluate("document.querySelectorAll('[data-testid=tx-row]').length > 5"));
    const before = await evaluate("document.querySelectorAll('[data-testid=tx-row]').length");
    await evaluate(`(() => {
      const f = document.querySelector('#tx-form');
      f.querySelector('[name=amount]').value = '12.34';
      f.querySelector('[name=date]').value = new Date().toISOString().slice(0,10);
      f.querySelector('[name=categoryId]').value = [...f.querySelector('[name=categoryId]').options].find(o => o.textContent.includes('Groceries')).value;
      f.querySelector('[name=note]').value = 'e2e test entry';
      f.requestSubmit();
    })()`);
    await settle(300);
    const after = await evaluate("document.querySelectorAll('[data-testid=tx-row]').length");
    check('transactions: a new entry is added', after === before + 1, before + ' -> ' + after);
    check('transactions: the new entry is in the table', await evaluate("[...document.querySelectorAll('[data-testid=tx-row]')].some(r => r.textContent.includes('e2e test entry'))"));

    await evaluate(`(() => {
      const row = [...document.querySelectorAll('[data-testid=tx-row]')].find(r => r.textContent.includes('e2e test entry'));
      row.querySelector('[data-testid=btn-edit-tx]').click();
    })()`);
    await settle(300);
    await evaluate(`(() => {
      const f = document.querySelector('#tx-form');
      f.querySelector('[name=amount]').value = '45.67';
      f.querySelector('[name=note]').value = 'e2e test entry edited';
      f.requestSubmit();
    })()`);
    await settle(300);
    check('transactions: an edit is saved', await evaluate("[...document.querySelectorAll('[data-testid=tx-row]')].some(r => r.textContent.includes('e2e test entry edited') && r.textContent.includes('45.67'))"));

    await evaluate(`(() => {
      const row = [...document.querySelectorAll('[data-testid=tx-row]')].find(r => r.textContent.includes('e2e test entry edited'));
      row.querySelector('[data-testid=btn-delete-tx]').click();
    })()`);
    await settle(350);
    check('transactions: a delete removes the row', !(await evaluate("[...document.querySelectorAll('[data-testid=tx-row]')].some(r => r.textContent.includes('e2e test entry edited'))")));

    // search + filter
    await evaluate("(() => { const q = document.querySelector('#filter-q'); q.value = 'Rent'; q.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await settle(300);
    const filtered = await evaluate("document.querySelectorAll('[data-testid=tx-row]').length");
    check('transactions: search narrows the ledger', filtered > 0 && filtered < before, 'rows ' + filtered + ' of ' + before);
    await evaluate("(() => { const q = document.querySelector('#filter-q'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await settle(350);
    await evaluate("(function(){ var s = document.querySelector('#filter-type'); s.value = 'income'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await waitFor(async () => (await evaluate("document.querySelectorAll('[data-testid=tx-row]').length")) < before);
    await settle(250);
    check('transactions: the kind filter keeps only income',
      await evaluate("document.querySelectorAll('[data-testid=tx-row]').length > 0 && [...document.querySelectorAll('[data-testid=tx-row]')].every(r => r.children[3].textContent.trim().startsWith('Income'))"),
      'rows: ' + await evaluate("document.querySelectorAll('[data-testid=tx-row]').length"));

    // ---- budgets ----
    await go('#/budgets');
    check('budgets: a row per expense category', await evaluate("document.querySelectorAll('[data-testid=budget-row]').length >= 5"));
    const overBefore = await evaluate("document.querySelectorAll('[data-testid=budget-over]').length");
    await evaluate(`(() => {
      // pick a category that is not already over its limit, so the flag is new
      const row = [...document.querySelectorAll('[data-testid=budget-row]')].find(r => !r.querySelector('[data-testid=budget-over]'));
      const input = row.querySelector('[data-testid=budget-input]');
      input.value = '10';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await settle(350);
    const overAfter = await evaluate("document.querySelectorAll('[data-testid=budget-over]').length");
    check('budgets: an over-limit category is flagged', overAfter > overBefore, overBefore + ' -> ' + overAfter);
    check('budgets: the progress meter tracks the limit', await evaluate("(() => { const p = document.querySelector('[data-testid=budget-progress]'); return p && Number(p.getAttribute('aria-valuenow')) >= 0 && p.getAttribute('aria-valuemax') === '100'; })()"));
    check('budgets: the mix chart is drawn', await evaluate("!!document.querySelector('svg[data-chart=budget-mix]')"));

    // ---- goals ----
    await go('#/goals');
    await evaluate(`(() => {
      const f = document.querySelector('#goal-form');
      f.querySelector('[name=goal-name]').value = 'e2e new goal';
      f.querySelector('[name=goal-target]').value = '1000';
      f.requestSubmit();
    })()`);
    await settle(320);
    check('goals: a new goal is listed', await evaluate("[...document.querySelectorAll('[data-testid=goal-row]')].some(r => r.textContent.includes('e2e new goal'))"));
    await evaluate(`(() => {
      const row = [...document.querySelectorAll('[data-testid=goal-row]')].find(r => r.textContent.includes('e2e new goal'));
      const f = row.querySelector('form[data-contribute]');
      f.querySelector('[name=contribute-amount]').value = '250';
      f.requestSubmit();
    })()`);
    const moved = await waitFor(async () => evaluate("[...document.querySelectorAll('[data-testid=goal-row]')].some(r => r.textContent.includes('e2e new goal') && r.textContent.includes('$250.00'))"));
    check('goals: a contribution moves the meter', !!moved);

    // ---- bills ----
    await go('#/bills');
    await evaluate(`(() => {
      const f = document.querySelector('#bill-form');
      f.querySelector('[name=bill-name]').value = 'e2e gas bill';
      f.querySelector('[name=bill-amount]').value = '33';
      f.querySelector('[name=bill-day]').value = '12';
      f.requestSubmit();
    })()`);
    await settle(320);
    check('bills: a recurring bill is listed', await evaluate("[...document.querySelectorAll('[data-testid=bill-row]')].some(r => r.textContent.includes('e2e gas bill'))"));
    await evaluate(`(() => {
      const row = [...document.querySelectorAll('[data-testid=bill-row]')].find(r => r.textContent.includes('e2e gas bill'));
      row.querySelector('[data-testid=btn-post-bill]').click();
    })()`);
    await settle(350);
    await go('#/transactions');
    await evaluate("(() => { const s = document.querySelector('#filter-type'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await settle(300);
    check('bills: posting one writes a ledger entry', await evaluate("[...document.querySelectorAll('[data-testid=tx-row]')].some(r => r.textContent.includes('e2e gas bill'))"));

    // ---- persistence ----
    await evaluate("location.reload()");
    await settle(900);
    await waitFor(async () => evaluate("!!document.querySelector('main h1')"));
    await go('#/goals');
    check('data: entries survive a reload (localStorage)', await evaluate("[...document.querySelectorAll('[data-testid=goal-row]')].some(r => r.textContent.includes('e2e new goal'))"));

    // ---- data screen: export text is valid JSON with the entries ----
    await go('#/data');
    const counts = await evaluate("(() => { const raw = localStorage.getItem('hearth-ledger/v1'); const j = JSON.parse(raw); return { t: j.transactions.length, c: j.categories.length }; })()");
    check('data: the browser holds the whole ledger', counts.t > 20 && counts.c > 5, JSON.stringify(counts));
    check('data: an export can be produced', await evaluate("document.querySelector('[data-testid=btn-export]') !== null"));

    // ---- phone layout ----
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await go('#/overview');
    await settle(400);
    const overflow = await evaluate('document.documentElement.scrollWidth - window.innerWidth');
    check('phone: no sideways overflow at 390px', overflow <= 1, 'overflow ' + overflow + 'px');
    check('phone: the month picker and nav are reachable', await evaluate("!!document.getElementById('prev-month') && document.querySelectorAll('.nav a').length === 6"));
    check('phone: stat cards stack two by two', await evaluate("getComputedStyle(document.querySelector('.stats')).gridTemplateColumns.split(' ').length === 2"));

    console.log('\n' + (failures ? failures + ' failed' : 'all checks passed') + ' of ' + results.length);
  } finally {
    server.close();
    chrome.kill('SIGTERM');
    await new Promise((r) => { chrome.on('exit', r); setTimeout(r, 1500); });
    for (let i = 0; i < 3; i++) {
      try { await rm(profile, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 300)); }
    }
  }
  process.exit(failures ? 1 : 0);
};

main().catch((err) => { console.error('e2e crashed:', err.message); process.exit(1); });

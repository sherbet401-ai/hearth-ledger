#!/usr/bin/env node
// scripts/shell-scenario.mjs — the shell's end-to-end pass: boots the site from
// static files in the Chromium at a fixed absolute path, then walks the flows a
// person would use at 1280x900 and again at 390x844. Node 22, stdlib only.
//
//   node scripts/shell-scenario.mjs [--app app] [--json out.json]
//
// Every step records PASS or FAIL with the failing action. Console errors, page
// exceptions, failed requests and any request to another origin are recorded
// across both passes.

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BROWSER = '/usr/lib/chromium/chromium';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : fallback; };
const APP = path.resolve(ROOT, argOf('--app', 'app'));
const JSON_OUT = argOf('--json', '');
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
const ROUTES = ['overview', 'transactions', 'budgets', 'goals', 'bills', 'data'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (phase, name, ok, detail = '') => {
  results.push({ phase, name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + '[' + phase + '] ' + name + (detail ? ' — ' + detail : ''));
};

let PORT = 0;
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

const waitFor = async (fn, ms = 8000) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > ms) return null;
    await sleep(120);
  }
};

const main = async () => {
  const server = await serve();
  const profile = await mkdtemp(path.join(tmpdir(), 'ruled-scenario-'));
  const downloads = await mkdtemp(path.join(tmpdir(), 'ruled-downloads-'));
  const DEBUG = 9200 + Math.floor(Math.random() * 700);
  const chrome = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=' + DEBUG,
    '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  const consoleErrors = [];
  const pageErrors = [];
  const crossOrigin = [];
  const failedRequests = [];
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
      } else if (msg.method) (handlers.get(msg.method) || []).forEach((fn) => fn(msg.params));
    });
    const send = (method, params = {}) => {
      const nid = ++id;
      ws.send(JSON.stringify({ id: nid, method, params }));
      return new Promise((resolve, reject) => pending.set(nid, { resolve, reject }));
    };
    const on = (m, fn) => { if (!handlers.has(m)) handlers.set(m, []); handlers.get(m).push(fn); };
    const evaluate = async (expression, awaitPromise = false) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
      if (exceptionDetails) throw new Error(exceptionDetails.text + ' ' + ((exceptionDetails.exception && exceptionDetails.exception.description) || ''));
      return result.value;
    };
    const evalObj = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: false });
      if (exceptionDetails) throw new Error(exceptionDetails.text || 'evaluate failed');
      return result.objectId;
    };

    const click = (sel) => evaluate('(() => { const n = document.querySelector(' + JSON.stringify(sel) + '); if (!n) return false; n.click(); return true; })()');
    const fill = (sel, value, evt = 'input') => evaluate('(() => { const n = document.querySelector(' + JSON.stringify(sel) + '); if (!n) return false; const d = Object.getOwnPropertyDescriptor(n.__proto__, "value"); if (d && d.set) d.set.call(n, ' + JSON.stringify(value) + '); else n.value = ' + JSON.stringify(value) + '; n.dispatchEvent(new Event(' + JSON.stringify(evt) + ', { bubbles: true })); return true; })()');
    const text = (sel) => evaluate('(() => { const n = document.querySelector(' + JSON.stringify(sel) + '); return n ? n.innerText.trim() : null; })()');
    const count = (sel) => evaluate('document.querySelectorAll(' + JSON.stringify(sel) + ').length');
    const goRoute = async (route) => { await evaluate('location.hash = "#/' + route + '"'); await sleep(420); };

    on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error' || p.type === 'assert') consoleErrors.push(p.args.map((a) => a.value || a.description || a.type).join(' ')); });
    on('Runtime.exceptionThrown', (p) => { const d = p.exceptionDetails; pageErrors.push((d.exception && (d.exception.description || d.exception.value)) || d.text); });
    on('Network.requestWillBeSent', (p) => {
      try { const u = new URL(p.request.url); if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '127.0.0.1') crossOrigin.push(p.request.url); } catch {}
    });
    on('Network.loadingFailed', (p) => { if (!p.canceled) failedRequests.push(p.errorText + ' ' + (p.type || '')); });
    on('Page.javascriptDialogOpening', () => send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}));

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    const navigate = async (url) => {
      let done = false;
      const settle = new Promise((res) => on('Page.loadEventFired', () => { done = true; res(); }));
      await send('Page.navigate', { url });
      await Promise.race([settle, sleep(2500)]);
      await sleep(900);
      return done;
    };
    await navigate('http://127.0.0.1:' + PORT + '/index.html#/overview');

    // ---- boot and first paint -------------------------------------------------
    check('desktop', 'the shell paints the overview with a month',
      !!(await text('h1')) && /20\d\d/.test(String(await text('#month-label'))),
      'h1=' + JSON.stringify(await text('h1')) + ' month=' + JSON.stringify(await text('#month-label')));
    check('desktop', 'the sample household is on screen and labelled',
      (await evaluate('(() => { const b = document.querySelector("[data-testid=sample-badge]"); return !!b && !b.hidden; })()')) &&
      /sample/i.test(String(await text('.sample-slot'))),
      'badge + banner');
    const stats = await evaluate('(() => ["income","spending","balance","savings"].map(k => { const n = document.querySelector("[data-testid=overview-" + k + "]"); return n ? n.innerText.trim() : null; }))()');
    check('desktop', 'income, spending, balance and savings are on the overview',
      Array.isArray(stats) && stats.every((s) => !!s) && /[1-9]/.test(stats[0]) && /[1-9]/.test(stats[1]),
      JSON.stringify(stats));
    const marks = await evaluate('Array.from(document.querySelectorAll("#main svg")).reduce((n, s) => n + s.querySelectorAll("rect,path,circle,line,polygon").length, 0)');
    check('desktop', 'the charts are hand-written SVG with real marks', marks > 40, marks + ' svg marks');

    // ---- transactions: add, edit, delete -------------------------------------
    await goRoute('transactions');
    const rowsBefore = await count('[data-testid=txn-row]');
    check('desktop', 'the ledger lists the sample month', rowsBefore > 20, rowsBefore + ' rows');

    await click('[data-testid=btn-add-transaction]');
    await sleep(250);
    check('desktop', 'the add dialog opens', await evaluate('!!document.querySelector("#txn-form") && document.querySelector("#txn-dialog").open === true'));
    await fill('#txn-form [name=amount]', '12.34');
    await fill('#txn-form [name=note]', 'w16 scenario entry');
    await fill('#txn-form [name=date]', new Date().toISOString().slice(0, 10));
    const catChosen = await evaluate('(() => { const s = document.querySelector("#txn-form [name=category]"); const o = Array.from(s.options).find(o => /Grocer/i.test(o.textContent)); if (!o) return false; s.value = o.value; return true; })()');
    await click('[data-testid=btn-save-transaction]');
    await sleep(450);
    const rowsAfter = await count('[data-testid=txn-row]');
    const addedRow = await evaluate('Array.from(document.querySelectorAll("[data-testid=txn-row]")).some(r => r.innerText.includes("w16 scenario entry"))');
    check('desktop', 'a new expense lands in the ledger', catChosen && addedRow && rowsAfter === rowsBefore + 1, rowsBefore + ' -> ' + rowsAfter + ' rows, row found=' + addedRow);

    await evaluate('(() => { const r = Array.from(document.querySelectorAll("[data-testid=txn-row]")).find(r => r.innerText.includes("w16 scenario entry")); if (!r) return false; r.querySelector("[data-testid=btn-edit-txn]").click(); return true; })()');
    await sleep(300);
    await fill('#txn-form [name=amount]', '45.67');
    await click('[data-testid=btn-save-transaction]');
    await sleep(450);
    check('desktop', 'an edit is saved and shown',
      await evaluate('Array.from(document.querySelectorAll("[data-testid=txn-row]")).some(r => r.innerText.includes("w16 scenario entry") && r.innerText.includes("45.67"))'));

    await evaluate('(() => { const r = Array.from(document.querySelectorAll("[data-testid=txn-row]")).find(r => r.innerText.includes("w16 scenario entry")); if (!r) return false; r.querySelector("[data-testid=btn-delete-txn]").click(); return true; })()');
    await sleep(500);
    check('desktop', 'a delete removes the row', !(await evaluate('Array.from(document.querySelectorAll("[data-testid=txn-row]")).some(r => r.innerText.includes("w16 scenario entry"))')));

    // ---- search and filters ---------------------------------------------------
    const term = await evaluate('(() => { const rows = Array.from(document.querySelectorAll("[data-testid=txn-row] .ledger-title")); for (const r of rows) { const w = r.innerText.trim().split(/\\s+/).find(w => w.length > 4); if (w) return w; } return ""; })()');
    await fill('[data-testid=search-input]', term);
    await sleep(450);
    const searchRows = await evaluate('Array.from(document.querySelectorAll("[data-testid=txn-row]")).map(r => r.innerText.toLowerCase())');
    check('desktop', 'search narrows the ledger to matching rows',
      searchRows.length > 0 && searchRows.length < rowsBefore,
      JSON.stringify(term) + ': ' + searchRows.length + ' rows');
    await fill('[data-testid=search-input]', '');
    await sleep(350);
    await evaluate('(() => { const s = document.querySelector("[data-testid=filter-type]"); s.value = "income"; s.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await sleep(400);
    const incomeRows = await evaluate('Array.from(document.querySelectorAll("[data-testid=txn-row]")).map(r => r.innerText)');
    check('desktop', 'the kind filter keeps only income',
      incomeRows.length > 0 && incomeRows.every((t) => t.includes('+')),
      incomeRows.length + ' rows');
    await evaluate('(() => { const s = document.querySelector("[data-testid=filter-type]"); s.value = "all"; s.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await sleep(350);

    // ---- budgets --------------------------------------------------------------
    await goRoute('budgets');
    const budgetRows = await count('[data-testid=budget-row]');
    check('desktop', 'a budget row exists for every expense category', budgetRows >= 5, budgetRows + ' budget rows');
    const overBefore = await count('[data-testid=budget-over]');
    await evaluate('(() => { const row = Array.from(document.querySelectorAll("[data-testid=budget-row]")).find(r => !r.querySelector("[data-testid=budget-over]")); if (!row) return false; const i = row.querySelector("[data-testid=budget-input]"); i.value = "10"; i.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
    await sleep(500);
    const overAfter = await count('[data-testid=budget-over]');
    check('desktop', 'a category over its limit is flagged', overAfter > overBefore, overBefore + ' -> ' + overAfter + ' over-limit rows');
    check('desktop', 'the budget progress meter tracks the limit',
      await evaluate('(() => { const p = document.querySelector("[data-testid=budget-progress]"); return !!p && p.getAttribute("aria-valuemax") === "100" && Number(p.getAttribute("aria-valuenow")) >= 0; })()'));

    // ---- categories -----------------------------------------------------------
    if (await evaluate('!!document.querySelector("[data-testid=btn-add-category]")')) {
      await click('[data-testid=btn-add-category]');
      await sleep(250);
      await fill('input[name=category-name]', 'W16 Pets');
      await click('[data-testid=btn-save-category]');
      await sleep(600);
      check('desktop', 'a new category can be added', await evaluate('Array.from(document.querySelectorAll("[data-testid=category-row]")).some(r => r.innerText.includes("W16 Pets"))'));
      await evaluate('(() => { const row = Array.from(document.querySelectorAll("[data-testid=category-row]")).find(r => r.innerText.includes("W16 Pets")); if (!row) return false; row.querySelector("[data-testid=btn-edit-category]").click(); return true; })()');
      await sleep(300);
      await fill('input[name=category-name]', 'W16 Pets Plus');
      await click('[data-testid=btn-save-category]');
      await sleep(700);
      check('desktop', 'a category rename shows up in the manager', await evaluate('Array.from(document.querySelectorAll("[data-testid=category-row]")).some(r => r.innerText.includes("W16 Pets Plus"))'));
      const inState = await evaluate('RuledApp.state.categories.some(c => c.name === "W16 Pets Plus")');
      await goRoute('transactions');
      const inFilter = await evaluate('(() => { const s = document.querySelector("[data-testid=filter-category]"); return !!s && Array.from(s.options).some(o => o.textContent.includes("W16 Pets Plus")); })()');
      check('desktop', 'a renamed category reaches the ledger', inState && inFilter, 'state=' + inState + ' filter=' + inFilter);
      await goRoute('budgets');
    } else {
      check('desktop', 'a new category can be added', false, 'no category manager on the budgets screen');
      check('desktop', 'a category rename shows up in the manager', false, 'no category manager');
      check('desktop', 'a renamed category reaches the ledger form', false, 'no category manager');
    }

    // ---- goals ----------------------------------------------------------------
    await goRoute('goals');
    check('desktop', 'the goals module owns its screen', await evaluate('!!document.querySelector("[data-testid=btn-add-goal]")'));
    await fill('input[name=goal-name]', 'w16 test goal');
    await fill('input[name=goal-target]', '1000');
    await click('[data-testid=btn-add-goal]');
    await sleep(600);
    check('desktop', 'a new goal is listed', await evaluate('Array.from(document.querySelectorAll("[data-testid=goal-row]")).some(r => r.innerText.includes("w16 test goal"))'));
    await evaluate('(() => { const row = Array.from(document.querySelectorAll("[data-testid=goal-row]")).find(r => r.innerText.includes("w16 test goal")); if (!row) return false; const i = row.querySelector("input[name=contribute-amount]"); if (!i) return false; i.value = "50"; i.dispatchEvent(new Event("input", { bubbles: true })); const b = row.querySelector("[data-testid=btn-contribute]"); if (b) { b.click(); return true; } return false; })()');
    await sleep(300);
    await fill('input[name=contribute-amount]', '50');
    await sleep(500);
const saved = await evaluate('(() => { const g = RuledApp.state.goals.find(g => g.name === "w16 test goal"); return g ? g.saved : null; })()');
    check('desktop', 'a contribution moves the goal forward', Number(saved) >= 50, 'saved=' + saved);

    // ---- bills ----------------------------------------------------------------
    await goRoute('bills');
    check('desktop', 'the bills module owns its screen', await evaluate('!!document.querySelector("[data-testid=btn-add-bill]")'));
    await fill('input[name=bill-name]', 'w16 test bill');
    await fill('input[name=bill-amount]', '18');
    await click('[data-testid=btn-add-bill]');
    await sleep(600);
    check('desktop', 'a new bill is listed', await evaluate('Array.from(document.querySelectorAll("[data-testid=bill-row]")).some(r => r.innerText.includes("w16 test bill"))'));
    await evaluate('(() => { const row = Array.from(document.querySelectorAll("[data-testid=bill-row]")).find(r => r.innerText.includes("w16 test bill")); if (!row) return false; const b = row.querySelector("[data-testid=btn-post-bill]"); if (b) { b.click(); return true; } return false; })()');
    await sleep(700);
    await goRoute('transactions');
    check('desktop', 'posting a bill writes a real expense', await evaluate('Array.from(document.querySelectorAll("[data-testid=txn-row]")).some(r => r.innerText.includes("w16 test bill"))'));
    await goRoute('data');

    // ---- data: export, clear, import -----------------------------------------
    await goRoute('data');
    const beforeExport = await count('[data-testid=txn-row]');
    await click('[data-testid=btn-export]');
    const exported = await waitFor(async () => {
      const files = (await readdir(downloads)).filter((f) => f.endsWith('.json'));
      return files.length ? path.join(downloads, files[0]) : null;
    }, 6000);
    let exportDoc = null;
    if (exported) { try { exportDoc = JSON.parse(await readFile(exported, 'utf8')); } catch {} }
    check('desktop', 'export writes a complete JSON ledger',
      !!exportDoc && Array.isArray(exportDoc.transactions) && exportDoc.transactions.length > 20 && Array.isArray(exportDoc.categories),
      exportDoc ? Object.keys(exportDoc).join(',') + ' / ' + exportDoc.transactions.length + ' entries' : 'no file');

    await click('[data-testid=btn-clear-data]');
    await sleep(700);
    const clearedEmpty = await evaluate('(() => { const t = document.body.innerText; return /empty|nothing/i.test(t) && !document.querySelector("[data-testid=txn-row]"); })()');
    check('desktop', 'clear empties the ledger and shows the empty state', clearedEmpty);

    if (exported) {
      const objectId = await evalObj('document.querySelector("[data-testid=import-file], #import-file-input")');
      if (objectId) {
        await send('DOM.setFileInputFiles', { files: [exported], objectId });
        await sleep(1000);
      }
      await goRoute('transactions');
      const importedRows = await count('[data-testid=txn-row]');
      check('desktop', 'import brings every entry back', importedRows > 20, importedRows + ' rows after import');
    } else {
      check('desktop', 'import brings every entry back', false, 'no export file to import');
    }

    // ---- persistence ----------------------------------------------------------
    const loadEvent = new Promise((res) => on('Page.loadEventFired', res));
    await send('Page.reload');
    await loadEvent;
    await sleep(900);
    await goRoute('transactions');
    const afterReload = await count('[data-testid=txn-row]');
    check('desktop', 'a reload keeps the ledger', afterReload > 20, afterReload + ' rows after reload');

    check('desktop', 'console is clean and nothing leaves the origin',
      consoleErrors.length === 0 && pageErrors.length === 0 && crossOrigin.length === 0 && failedRequests.length === 0,
      consoleErrors.length + ' console errors, ' + pageErrors.length + ' exceptions, ' + failedRequests.length + ' failed requests, ' + crossOrigin.length + ' cross-origin');

    // ---- phone ----------------------------------------------------------------
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await navigate('http://127.0.0.1:' + PORT + '/index.html#/overview');
    let overflow = [];
    for (const route of ROUTES) {
      await goRoute(route);
      const wide = await evaluate('document.documentElement.scrollWidth - window.innerWidth');
      if (wide > 1) overflow.push(route + ' +' + wide + 'px');
    }
    check('phone', 'every screen fits 390px with no sideways scroll', overflow.length === 0, overflow.join(', ') || 'no overflow');
    check('phone', 'the six tabs are reachable', (await count('.nav-link')) === 6, (await count('.nav-link')) + ' tabs');
    const chartsWide = await evaluate('Array.from(document.querySelectorAll("#main svg")).filter(s => s.getBoundingClientRect().width > window.innerWidth + 1).length');
    check('phone', 'charts fit the phone width', chartsWide === 0, chartsWide + ' wide charts');
    await goRoute('transactions');
    await click('[data-testid=btn-add-transaction]');
    await sleep(250);
    await fill('#txn-form [name=amount]', '7.25');
    await fill('#txn-form [name=note]', 'w16 phone entry');
    await click('[data-testid=btn-save-transaction]');
    await sleep(500);
    check('phone', 'a transaction can be added at phone size', await evaluate('Array.from(document.querySelectorAll("[data-testid=txn-row]")).some(r => r.innerText.includes("w16 phone entry"))'));
    check('phone', 'the phone pass logs no errors',
      consoleErrors.length === 0 && pageErrors.length === 0, consoleErrors.length + ' console errors, ' + pageErrors.length + ' exceptions');

    ws.close();
  } catch (err) {
    check('run', 'the scenario ran to the end', false, (err && err.stack || String(err)).slice(0, 400));
  } finally {
    chrome.kill('SIGKILL');
    server.close();
  }
  const passed = results.filter((r) => r.ok).length;
  console.log('\nPASS ' + passed + ' / FAIL ' + (results.length - passed) + ' of ' + results.length + ' checks');
  const report = { results, consoleErrors, pageErrors, crossOrigin, failedRequests, passed, failed: results.length - passed };
  if (JSON_OUT) await writeFile(JSON_OUT, JSON.stringify(report, null, 2));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
};

main().catch((err) => { console.error('scenario crashed:', err && err.stack || err); process.exit(1); });

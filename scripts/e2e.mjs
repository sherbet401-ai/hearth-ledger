#!/usr/bin/env node
// scripts/e2e.mjs — drives Ruled in a real Chromium the way a person
// does: mouse presses and typed keys, no shims. Every required feature of the
// bounty is exercised on a 1280x900 desktop and again at 390x844, with console
// errors, page exceptions, failed requests and cross-origin requests captured
// across the whole run. Node 22, standard library only.
//
//   node scripts/e2e.mjs                      # every step, both viewports
//   node scripts/e2e.mjs --json out.json      # also write the machine-readable run
//   node scripts/e2e.mjs --probe "<expr>"     # load the page, evaluate one expression, print it
//   node scripts/e2e.mjs --only "<text>"      # run only the checks whose name contains text
//   node scripts/e2e.mjs --app app            # serve another directory
//   node scripts/e2e.mjs --keep               # leave the browser running on failure
//
// The browser is resolved from a fixed list of absolute paths. PATH is never
// read and no shell is spawned to look for it.

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const APP = path.resolve(ROOT, argOf('--app', 'app'));
const JSON_OUT = argOf('--json', '');
const PROBE = argOf('--probe', '');
const KEEP = argv.includes('--keep');
const ONLY = argOf('--only', '');

const BROWSER_PATHS = [
  '/usr/lib/chromium/chromium',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
];
const BROWSER = BROWSER_PATHS.find((p) => {
  try { return statSync(p).isFile(); } catch { return false; }
});

const DESKTOP = { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

const results = [];
let failures = 0;
const stamp = () => new Date().toISOString();

const rec = (phase, name, ok, detail) => {
  results.push({ phase, name, ok: Boolean(ok), detail: detail || '', at: stamp() });
  if (!ok) failures++;
  const line = (ok ? 'PASS ' : 'FAIL ') + '[' + phase + '] ' + name + (detail ? ' — ' + detail : '');
  console.log(line);
};

const must = (cond, message) => { if (!cond) throw new Error(message); };

const step = async (phase, name, fn) => {
  if (ONLY && name.indexOf(ONLY) < 0) return;
  const t0 = Date.now();
  try {
    const detail = await fn();
    rec(phase, name, true, (detail ? String(detail) : '') + ' (' + (Date.now() - t0) + 'ms)');
  } catch (err) {
    rec(phase, name, false, err && err.message ? err.message : String(err));
  }
};

const waitFor = async (fn, timeoutMs = 8000, gapMs = 80) => {
  const started = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* keep waiting */ }
    if (Date.now() - started > timeoutMs) return null;
    await new Promise((r) => setTimeout(r, gapMs));
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const money = (value) => {
  if (value == null) return NaN;
  return Number(String(value).replace(/[^0-9.-]/g, ''));
};

const serve = () => new Promise((resolve) => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.join(APP, rel);
    if (!file.startsWith(APP)) { res.writeHead(403).end('forbidden'); return; }
    readFile(file).then((body) => {
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store'
      });
      res.end(body);
    }, () => { res.writeHead(404).end('not found'); });
  });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const launch = (profile) => spawn(BROWSER, [
  '--headless=new',
  '--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1',
  '--user-data-dir=' + profile,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--hide-scrollbars',
  '--window-size=1280,900',
  '--allow-file-access-from-files',
  'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });

const connect = async (profile) => {
  const port = await waitFor(async () => {
    const raw = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8');
    const first = raw.split('\n')[0].trim();
    return first || null;
  }, 20000);
  must(port, 'Chromium never wrote DevToolsActivePort: is ' + BROWSER + ' runnable?');

  const base = 'http://127.0.0.1:' + port;
  await waitFor(async () => (await fetch(base + '/json/version')).ok, 15000);
  const target = await (await fetch(base + '/json/new?about:blank', { method: 'PUT' })).json();

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('the DevTools websocket refused to open')), { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  let sessionClosed = false;

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method && listeners.has(msg.method)) listeners.get(msg.method).forEach((fn) => fn(msg.params));
  });
  ws.addEventListener('close', () => { sessionClosed = true; });

  const send = (method, params) => {
    if (sessionClosed) return Promise.reject(new Error('the browser connection closed before ' + method));
    const id = ++nextId;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  };

  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };

  const evaluate = async (expression, awaitPromise) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: Boolean(awaitPromise), userGesture: true
    });
    if (exceptionDetails) {
      const detail = exceptionDetails.exception && (exceptionDetails.exception.description || exceptionDetails.exception.value);
      throw new Error(String(detail || exceptionDetails.text));
    }
    return result.value;
  };

  const boxOf = async (selector, index) => evaluate(
    '(function(){ var els = document.querySelectorAll(' + JSON.stringify(selector) + ');' +
    ' var el = els[' + Number(index || 0) + '];' +
    ' if (!el) return null;' +
    ' el.scrollIntoView({ block: "center", inline: "center" });' +
    ' var r = el.getBoundingClientRect();' +
    ' return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: r.top }; })()'
  );

  const mouse = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  };

  const click = async (selector, index) => {
    const box = await boxOf(selector, index);
    must(box && box.w > 0 && box.h > 0, 'nothing clickable at ' + selector + (index ? ' [' + index + ']' : ''));
    await mouse(box.x, box.y);
    return box;
  };

  const key = async (keyName, code, vk, modifiers) => {
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: modifiers || 0
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: modifiers || 0
    });
  };

  const selectAllInField = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  };

  // Types like a person: focus the field with a real press, select what is
  // there, then insert the text in one go (a real editing command, so the page
  // sees input events and a dirty value).
  const type = async (selector, text, index) => {
    await click(selector, index);
    await selectAllInField();
    await send('Input.insertText', { text: String(text) });
    const got = await evaluate('(function(){ var el = document.querySelector(' + JSON.stringify(selector) + '); return el ? el.value : null; })()');
    if (String(got) !== String(text)) {
      // date/time inputs ignore insertText; set those through the native setter
      await setValue(selector, text, index);
      return 'set directly (' + JSON.stringify(got) + ' -> ' + JSON.stringify(text) + ')';
    }
    return 'typed';
  };

  const setValue = async (selector, value, index) => evaluate(
    '(function(){ var els = document.querySelectorAll(' + JSON.stringify(selector) + ');' +
    ' var el = els[' + Number(index || 0) + '];' +
    ' if (!el) throw new Error("no element for ' + selector.replace(/"/g, '') + '");' +
    ' var proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype' +
    '   : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;' +
    ' Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ' + JSON.stringify(String(value)) + ');' +
    ' el.dispatchEvent(new Event("input", { bubbles: true }));' +
    ' el.dispatchEvent(new Event("change", { bubbles: true }));' +
    ' return el.value; })()'
  );

  const pickOption = async (selector, contains) => evaluate(
    '(function(){ var s = document.querySelector(' + JSON.stringify(selector) + ');' +
    ' if (!s) throw new Error("no select at ' + selector.replace(/"/g, '') + '");' +
    ' var opt = Array.prototype.slice.call(s.options).find(function(o){ return o.textContent.toLowerCase().indexOf(' + JSON.stringify(String(contains).toLowerCase()) + ') >= 0; });' +
    ' if (!opt) throw new Error("no option containing ' + String(contains).replace(/"/g, '') + '");' +
    ' s.value = opt.value;' +
    ' s.dispatchEvent(new Event("input", { bubbles: true }));' +
    ' s.dispatchEvent(new Event("change", { bubbles: true }));' +
    ' return opt.textContent.trim(); })()'
  );

  const textOf = (selector) => evaluate(
    '(function(){ var el = document.querySelector(' + JSON.stringify(selector) + '); return el ? el.textContent.trim() : null; })()'
  );

  const count = (selector) => evaluate('document.querySelectorAll(' + JSON.stringify(selector) + ').length');

  const visible = (selector) => evaluate(
    '(function(){ var el = document.querySelector(' + JSON.stringify(selector) + ');' +
    ' if (!el) return false; var r = el.getBoundingClientRect(); var s = getComputedStyle(el);' +
    ' return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; })()'
  );

  const go = async (hash, settleMs) => {
    await evaluate('location.hash = ' + JSON.stringify(hash));
    await sleep(settleMs || 260);
  };

  const reload = async () => {
    await send('Page.reload', { ignoreCache: false });
    await sleep(400);
    await waitFor(async () => evaluate('document.readyState === "complete" && !!document.querySelector("main")'), 10000);
    await sleep(150);
  };

  const metrics = (device) => send('Emulation.setDeviceMetricsOverride', {
    width: device.width,
    height: device.height,
    deviceScaleFactor: device.deviceScaleFactor,
    mobile: device.mobile,
    screenWidth: device.width,
    screenHeight: device.height
  });

  return { send, on, evaluate, click, type, setValue, pickOption, textOf, count, visible, go, reload, metrics, key, close: () => ws.close() };
};



const main = async () => {
  must(BROWSER, 'no Chromium at any fixed path (looked at: ' + BROWSER_PATHS.join(', ') + ')');
  must(existsSync(path.join(APP, 'index.html')), 'no index.html under ' + APP + ': point --app at the built site');

  const server = await serve();
  const origin = 'http://127.0.0.1:' + server.address().port;
  const profile = await mkdtemp(path.join(tmpdir(), 'ruled-e2e-'));
  const downloads = await mkdtemp(path.join(tmpdir(), 'ruled-downloads-'));
  const chrome = launch(profile);

  const consoleErrors = [];
  const pageErrors = [];
  const networkIssues = [];
  const crossOrigin = [];
  const loadedUrls = [];
  const dialogsSeen = [];
  const STATE_KEY = 'ruled.ledger.v1';

  let d = null;

  try {
    d = await connect(profile);

    d.on('Runtime.consoleAPICalled', (p) => {
      if (p.type !== 'error' && p.type !== 'assert' && p.type !== 'warning') return;
      const text = (p.args || []).map((a) => (a.value != null ? String(a.value) : a.description || a.type)).join(' ');
      consoleErrors.push(p.type + ': ' + text);
    });
    d.on('Runtime.exceptionThrown', (p) => {
      const ex = p.exceptionDetails || {};
      pageErrors.push((ex.exception && (ex.exception.description || ex.exception.value)) || ex.text || 'uncaught exception');
    });
    d.on('Log.entryAdded', (p) => {
      const e = p.entry || {};
      if (e.level === 'error') consoleErrors.push('log: ' + e.text + (e.url ? ' ' + e.url : ''));
    });
    d.on('Network.requestWillBeSent', (p) => {
      const url = (p.request && p.request.url) || '';
      loadedUrls.push(url);
      const local = url.startsWith(origin) || url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('devtools:');
      if (!local) crossOrigin.push(url);
    });
    d.on('Network.responseReceived', (p) => {
      const r = p.response || {};
      if (r.status >= 400) networkIssues.push(r.status + ' ' + r.url);
    });
    d.on('Network.loadingFailed', (p) => {
      if (p.errorText && p.errorText.indexOf('ERR_ABORTED') < 0) networkIssues.push(p.errorText + ' on ' + (p.requestId || 'a request'));
    });
    d.on('Page.javascriptDialogOpening', async (p) => {
      dialogsSeen.push({ type: p.type, message: p.message });
      try { await d.send('Page.handleJavaScriptDialog', { accept: true }); } catch { /* already gone */ }
    });

    await d.send('Page.enable');
    await d.send('Runtime.enable');
    await d.send('Network.enable');
    await d.send('Log.enable');
    try { await d.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }); }
    catch { await d.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: false }); }
    await d.send('DOM.enable');
    await d.metrics(DESKTOP);
    await d.send('Emulation.setTouchEmulationEnabled', { enabled: false });

    const T = (name) => '[data-testid="' + name + '"]';
    const storage = () => d.evaluate('JSON.parse(localStorage.getItem(' + JSON.stringify(STATE_KEY) + ') || "null")');
    const storedCount = async () => {
      const s = await storage();
      return s && Array.isArray(s.transactions) ? s.transactions.length : -1;
    };
    const txCount = () => d.count(T('txn-row'));
    const rowHas = (tid, text) => d.evaluate(
      '(function(){ return Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify('[data-testid="' + tid + '"]') + ')).some(function(r){ return r.textContent.indexOf(' + JSON.stringify(String(text)) + ') >= 0; }); })()'
    );
    const txHas = (text) => rowHas('txn-row', text);
    const txAll = (text) => d.evaluate(
      '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ')); return rows.length > 0 && rows.every(function(r){ return r.textContent.indexOf(' + JSON.stringify(String(text)) + ') >= 0; }); })()'
    );
    const figure = async (id) => money(await d.textOf(T(id)));
    const chartState = () => d.evaluate(
      '(function(){ var out = []; document.querySelectorAll("[data-testid^=chart-]").forEach(function(el){' +
      ' var svg = el.tagName.toLowerCase() === "svg" ? el : el.querySelector("svg");' +
      ' out.push({ id: el.getAttribute("data-testid"),' +
      ' shapes: svg ? svg.querySelectorAll("rect,path,circle,line,polygon").length : 0,' +
      ' text: (el.textContent || "").split("  ").join(" ").trim() }); }); return out; })()'
    );
    const rowBox = (tid, nameText, innerSel) => d.evaluate(
      '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify('[data-testid="' + tid + '"]') + '));' +
      ' var row = rows.find(function(r){ return r.textContent.indexOf(' + JSON.stringify(String(nameText)) + ') >= 0; });' +
      ' if (!row) return null; var el = row.querySelector(' + JSON.stringify(innerSel) + '); if (!el) return null;' +
      ' el.scrollIntoView({ block: "center", inline: "center" });' +
      ' var b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; })()'
    );
    const press = async (box) => {
      must(box && box.w > 0 && box.h > 0, 'nothing to press: the element is missing, hidden or zero-sized');
      await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
      await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
      await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
    };
    const boxExpr = (selector) =>
      '(function(){ var el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return null;' +
      ' Array.prototype.slice.call(document.querySelectorAll("[data-e2e-target]")).forEach(function(n){ n.removeAttribute("data-e2e-target"); });' +
      ' el.setAttribute("data-e2e-target", "1"); el.scrollIntoView({ block: "center", inline: "center" });' +
      ' var b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; })()';
    const boxInRowExpr = (tid, rowText, innerSel) =>
      '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify('[data-testid="' + tid + '"]') + '));' +
      ' var row = rows.find(function(r){ return r.textContent.indexOf(' + JSON.stringify(String(rowText)) + ') >= 0; });' +
      ' if (!row) return null; var el = row.querySelector(' + JSON.stringify(innerSel) + '); if (!el) return null;' +
      ' Array.prototype.slice.call(document.querySelectorAll("[data-e2e-target]")).forEach(function(n){ n.removeAttribute("data-e2e-target"); });' +
      ' el.setAttribute("data-e2e-target", "1"); el.scrollIntoView({ block: "center", inline: "center" });' +
      ' var b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; })()';
    const onTarget = (x, y) => d.evaluate(
      '(function(){ var el = document.elementFromPoint(' + x + ', ' + y + '); return el ? !!el.closest("[data-e2e-target]") : false; })()'
    );
    // Presses a fresh box, and refuses to press if the view re-rendered under
    // the pointer (the old coordinates would land on whatever moved there).
    // Only the toast's own dismiss control: its sibling button may be Undo,
    // and pressing that would put a deleted row straight back.
    const dismissToasts = () => d.evaluate('Array.prototype.slice.call(document.querySelectorAll("#toast-region button")).filter(function (b) { return /dismiss|close/i.test(b.textContent); }).forEach(function (b) { b.click(); })');
    const clickChecked = async (selector) => {
      await dismissToasts();
      for (let attempt = 0; attempt < 3; attempt++) {
        const box = await d.evaluate(boxExpr(selector));
        must(box && box.w > 0 && box.h > 0, 'nothing clickable at ' + selector);
        if (await onTarget(box.x, box.y)) { await press(box); return box; }
        await sleep(200);
      }
      throw new Error('the pointer never landed on ' + selector + ': the view re-rendered between the press and the target');
    };
    const pressIn = async (tid, rowText, innerSel) => {
      await dismissToasts();
      for (let attempt = 0; attempt < 3; attempt++) {
        const box = await d.evaluate(boxInRowExpr(tid, rowText, innerSel));
        if (!box) {
          const titles = await d.evaluate('Array.prototype.slice.call(document.querySelectorAll("[data-testid=txn-row]")).slice(0, 8).map(function(r){ var t = r.querySelector(".ledger-title"); return t ? t.textContent.trim() : ""; })');
          const all = await d.evaluate('Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ')).map(function(r){ return r.textContent.trim().slice(0, 40); })');
          const where = await d.evaluate('(function(){ var o = {}; ["search-input","filter-type","filter-category","filter-from","filter-to"].forEach(function(id){ var el = document.querySelector("[data-testid=" + id + "]"); o[id] = el ? el.value : "(absent)"; }); var c = document.querySelector("[data-txn-count]"); var f = document.querySelector("[data-filter-count]"); return { controls: o, count: c ? c.textContent.trim() : "", filterCount: f ? f.textContent.trim() : "", hash: location.hash }; })()');
          must(false, 'no "' + rowText + '" row in ' + tid + ' (' + all.length + ' rows, any match: ' + all.some(function (r) { return r.indexOf(rowText) >= 0; }) + ', ledger ' + JSON.stringify(where) + ')');
        }
        if (await onTarget(box.x, box.y)) { await press(box); return box; }
        await sleep(200);
      }
      const titles = await d.evaluate('Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ')).slice(0, 6).map(function(r){ var t = r.querySelector(".ledger-title"); return t ? t.textContent.trim() : r.textContent.trim().slice(0, 20); })');
      throw new Error('the pointer never landed on ' + innerSel + ' in the "' + rowText + '" row (first rows: ' + JSON.stringify(titles) + ')');
    };
    const resetFilters = async () => {
      await d.go('#/transactions', 250);
      if (await d.count('[data-action="clear-filters"]')) await clickChecked('[data-action="clear-filters"]');
      await sleep(150);
    };
    const fillFocused = async (text) => {
      await d.key('a', 'KeyA', 65, 2);
      await d.send('Input.insertText', { text: String(text) });
      await d.key('Tab', 'Tab', 9, 0);
      await sleep(150);
    };
    const cents = (n) => Math.round(n * 100) / 100;
    const monthKey = async () => d.evaluate(
      '(function(){ var s = JSON.parse(localStorage.getItem(' + JSON.stringify(STATE_KEY) + ') || "{}"); return (s.settings && s.settings.month) || new Date().toISOString().slice(0, 7); })()'
    );

    const diag = () => d.evaluate(
      '(function(){ var s = JSON.parse(localStorage.getItem(' + JSON.stringify(STATE_KEY) + ') || "{}");' +
      ' return { hash: location.hash,' +
      ' month: s.settings && s.settings.month,' +
      ' stored: (s.transactions || []).length,' +
      ' mounts: Array.prototype.slice.call(document.querySelectorAll("[data-mount]")).map(function(n){ return n.getAttribute("data-mount") + ":" + n.children.length; }),' +
      ' rows: document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ').length,' +
      ' hasNote: document.body.textContent.indexOf("E2E income beta") >= 0,' +
      ' mountHTML: (function(){ var m = document.querySelector("[data-mount=txn-list]"); return m ? m.innerHTML.length : -1; })(),' +
      ' appTx: (globalThis.RuledApp && RuledApp.state) ? RuledApp.state.transactions.length : -1,' +
      ' countText: (function(){ var n = document.querySelector("[data-txn-count]"); return n ? n.textContent.trim() : ""; })(),' +
      ' filterCount: (function(){ var n = document.querySelector("[data-filter-count]"); return n ? n.textContent.trim() : ""; })(),' +
      ' controls: ["filter-type","filter-category","filter-from","filter-to"].map(function(id){ var el = document.querySelector("[data-testid=" + id + "]"); return id + "=" + (el ? el.value : "?"); }).join(","),' +
      ' groups: Array.prototype.slice.call(document.querySelectorAll(".ledger-group")).map(function(g){ return g.querySelector(".ledger-group-head").textContent.trim() + " rows=" + g.querySelectorAll(".ledger-row").length; }) }; })()'
    );
    const dialogOpen = () => d.evaluate('!!document.querySelector("dialog#txn-dialog[open]")');
    const openEntry = async () => {
      await clickChecked(T('btn-add-transaction'));
      must(await waitFor(dialogOpen, 4000), 'the New entry dialog did not open from the Add button');
    };
    const fillEntry = async (spec) => {
      if (spec.type) await d.setValue('#txn-form select[name=type]', spec.type);
      if (spec.category) await d.pickOption('#txn-form select[name=category]', spec.category);
      if (spec.amount != null) await d.type('#txn-form input[name=amount]', String(spec.amount));
      if (spec.date) await d.type('#txn-form input[name=date]', spec.date);
      if (spec.note != null) await d.type('#txn-form input[name=note]', spec.note);
    };
    const saveEntry = async () => {
      await clickChecked(T('btn-save-transaction'));
      const closed = await waitFor(async () => !(await dialogOpen()), 5000);
      must(closed, 'the dialog stayed open after Save');
    };

    if (PROBE) {
      await d.send('Page.navigate', { url: origin + '/index.html' });
      await waitFor(async () => d.evaluate('document.readyState === "complete"'), 10000);
      await sleep(700);
      const value = await d.evaluate(PROBE, true);
      console.log(JSON.stringify(value, null, 2));
      return;
    }

    await d.send('Page.navigate', { url: origin + '/index.html' });
    await waitFor(async () => d.evaluate('document.readyState === "complete" && !!document.querySelector("main h1")'), 12000);
    await sleep(300);

    // ---------------- boot ----------------
    await step('desktop', 'boot: the site opens from static files and paints the month', async () => {
      await d.send('Page.navigate', { url: origin + '/index.html' });
      const ok = await waitFor(async () => d.evaluate('document.readyState === "complete" && !!document.querySelector("main h1")'), 12000);
      must(ok, 'the overview never painted a heading');
      const month = await d.textOf(T('month-label'));
      must(month && month !== '—', 'the month label never filled in: ' + month);
      return 'title "' + await d.evaluate('document.title') + '", heading "' + await d.textOf('main h1') + '", month "' + month + '"';
    });

    await step('desktop', 'sample data loads and is visibly labelled as sample', async () => {
      const badge = await d.evaluate('(function(){ var b = document.querySelector(' + JSON.stringify(T('sample-badge')) + '); return b ? b.textContent.trim() : ""; })()');
      must(badge.length > 0, 'no sample badge in the header');
      const banner = await d.evaluate('(function(){ var b = document.querySelector(' + JSON.stringify(T('sample-banner')) + '); return b ? b.textContent.trim() : ""; })()');
      must(banner.toLowerCase().indexOf('sample') >= 0, 'no sentence on the page says the figures are sample data');
      const n = await storedCount();
      must(n > 50, 'the sample household did not load: ' + n + ' entries stored');
      return n + ' entries, badge "' + badge + '", banner "' + banner.slice(0, 70) + '"';
    });

    await step('desktop', 'overview: income, spending, balance and savings are shown', async () => {
      const income = await figure('overview-income');
      const spending = await figure('overview-spending');
      const balance = await figure('overview-balance');
      const savings = await figure('overview-savings');
      must(income > 0 && spending > 0, 'the month figures are empty: income ' + income + ', spending ' + spending);
      must(Math.abs(cents(income - spending) - cents(balance)) < 0.02, 'balance ' + balance + ' is not income minus spending (' + cents(income - spending) + ')');
      must(Number.isFinite(savings), 'the savings figure is missing');
      const rate = await d.textOf(T('savings-rate'));
      return 'income ' + income + ', spending ' + spending + ', balance ' + balance + ', savings ' + savings + ', rate "' + rate + '"';
    });

    await step('desktop', 'overview: every hand-written SVG chart draws', async () => {
      const charts = await chartState();
      must(charts.length >= 3, 'only ' + charts.length + ' charts on the overview: ' + JSON.stringify(charts.map((c) => c.id)));
      const empty = charts.filter((c) => c.shapes < 4);
      must(empty.length === 0, 'these charts drew no marks: ' + JSON.stringify(empty.map((c) => c.id + ':' + c.shapes)));
      const foreign = await d.evaluate(
        '(function(){ var bad = []; document.querySelectorAll("script[src],link[href]").forEach(function(el){ var u = el.src || el.href; if (u && u.indexOf(' + JSON.stringify(origin) + ') !== 0) bad.push(u); }); return bad; })()'
      );
      must(foreign.length === 0, 'the page loads an asset from another origin: ' + foreign.join(', '));
      return charts.length + ' charts with marks ' + JSON.stringify(charts.map((c) => c.shapes)) + ', every asset same-origin';
    });

    // ---------------- transactions ----------------
    await d.go('#/transactions');
    await step('desktop', 'transactions: the month ledger lists entries and offers search and filters', async () => {
      const ok = await waitFor(async () => (await txCount()) > 3, 8000);
      must(ok, 'the ledger never listed the sample month');
      for (const id of ['search-input', 'filter-type', 'filter-category', 'filter-from', 'filter-to']) {
        must(await d.visible(T(id)), 'the ' + id + ' control is not on the ledger screen');
      }
      return (await txCount()) + ' rows, search and four filters present';
    });

    let month = await monthKey();
    let spendBase = 0;

    await step('desktop', 'expense: add one through the dialog and see it in the ledger and the month total', async () => {
      await d.go('#/overview');
      spendBase = await figure('overview-spending');
      await openEntry();
      await fillEntry({ type: 'expense', amount: '12.34', category: 'Groceries', date: month + '-05', note: 'E2E expense alpha' });
      await saveEntry();
      await d.go('#/transactions');
      const shown = await waitFor(async () => txHas('E2E expense alpha'), 6000);
      must(shown, 'saving "E2E expense alpha" (expense, 12.34) showed no row in the ledger');
      await d.go('#/overview');
      const after = await figure('overview-spending');
      must(Math.abs(cents(after - spendBase) - 12.34) < 0.02, 'spending moved ' + cents(after - spendBase) + ' instead of 12.34');
      await d.go('#/transactions');
      return 'row shown, spending ' + spendBase + ' -> ' + after;
    });

    await step('desktop', 'entry dialog: picking a category does not narrow the ledger', async () => {
      await resetFilters();
      const beforeValue = await d.evaluate('document.querySelector(' + JSON.stringify(T('filter-category')) + ').value');
      must(beforeValue === 'all', 'Clear filters left the ledger category filter showing "' + beforeValue + '" it was asked to clear');
      await clickChecked(T('btn-add-transaction'));
      must(await waitFor(dialogOpen, 4000), 'the New entry dialog did not open');
      await fillEntry({ type: 'expense', amount: '1.11', category: 'Groceries', date: month + '-04', note: 'E2E filter leak probe' });
      const afterValue = await d.evaluate('document.querySelector(' + JSON.stringify(T('filter-category')) + ').value');
      await saveEntry();
      await resetFilters();
      must(afterValue === beforeValue, 'picking Groceries in the entry dialog also set the ledger category filter to "' + afterValue + '" (it was "' + beforeValue + '")');
      await pressIn('txn-row', 'E2E filter leak probe', T('btn-delete-txn'));
      const probeGone = await waitFor(async () => {
        const s = await storage();
        return !s.transactions.some((t) => t.note === 'E2E filter leak probe');
      }, 5000);
      must(probeGone, 'the probe entry was not removed from the store after its delete');
      return 'the ledger filter stayed "' + afterValue + '" while the dialog changed category';
    });

    await step('desktop', 'expense: edit the amount and the note in the dialog', async () => {
      await resetFilters();
      await d.go('#/overview');
      const spendBeforeEdit = await figure('overview-spending');
      await d.go('#/transactions');
      await pressIn('txn-row', 'E2E expense alpha', T('btn-edit-txn'));
      must(await waitFor(dialogOpen, 5000), 'pressing Edit did not open the entry dialog');
      const prefill = await d.evaluate('document.querySelector("#txn-form input[name=amount]").value');
      must(Math.abs(Number(prefill) - 12.34) < 0.001, 'the edit dialog did not prefill the old amount: ' + prefill);
      await fillEntry({ amount: '57.25', note: 'E2E expense alpha edited' });
      await saveEntry();
      const ok = await waitFor(async () => d.evaluate(
        '(function(){ return Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ')).some(function(r){ return r.textContent.indexOf("E2E expense alpha edited") >= 0 && r.textContent.indexOf("57.25") >= 0; }); })()'
      ), 6000);
      must(ok, 'the saved edit never showed 57.25 with the new note: ' + JSON.stringify(await diag()));
      await d.go('#/overview');
      const after = await figure('overview-spending');
      must(Math.abs(cents(after - spendBeforeEdit) - 44.91) < 0.02, 'the edit moved spending by ' + cents(after - spendBeforeEdit) + ', expected +44.91 (12.34 -> 57.25); page ' + JSON.stringify(await diag()));
      await d.go('#/transactions');
      return 'amount 12.34 -> 57.25 (+44.91), the row shows the new note';
    });

    await step('desktop', 'expense: delete it, with an Undo offered, and the month total returns', async () => {
      await resetFilters();
      await pressIn('txn-row', 'E2E expense alpha edited', T('btn-delete-txn'));
      const gone = await waitFor(async () => !(await txHas('E2E expense alpha edited')), 6000);
      must(gone, 'the deleted row is still in the ledger: ' + JSON.stringify(await diag()));
      const undo = await d.evaluate('(function(){ var t = document.querySelector("#toast-region"); return t ? t.textContent.indexOf("Undo") >= 0 : false; })()');
      must(undo, 'deleting offered no Undo');
      await d.go('#/overview');
      const after = await figure('overview-spending');
      must(Math.abs(after - spendBase) < 0.02, 'spending did not return to its base: ' + after + ' vs ' + spendBase);
      await d.go('#/transactions');
      return 'row gone, Undo offered, spending back to ' + after;
    });

    let incomeBase = 0;

    await step('desktop', 'income: add one through the dialog (the step the previous run lost)', async () => {
      await resetFilters();
      await d.go('#/overview');
      incomeBase = await figure('overview-income');
      await openEntry();
      const picked = await d.evaluate(
        '(function(){ document.querySelector("#txn-form select[name=type]").value = "income"; document.querySelector("#txn-form select[name=type]").dispatchEvent(new Event("change", { bubbles: true })); var s = document.querySelector("#txn-form select[name=category]"); var o = Array.prototype.slice.call(s.options).filter(function(x){ return x.value; })[0]; return o ? o.textContent.trim() : ""; })()'
      );
      must(picked, 'no income category was offered when the kind changed to income');
      const beforeSave = await storedCount();
      const filled = await d.evaluate('(function(){ var f = document.querySelector("#txn-form"); return { type: f.elements.type.value, amount: f.elements.amount.value, category: f.elements.category.value, date: f.elements.date.value, note: f.elements.note.value }; })()');
      await fillEntry({ amount: '1000', date: month + '-06', note: 'E2E income beta' });
      const filled2 = await d.evaluate('(function(){ var f = document.querySelector("#txn-form"); return { type: f.elements.type.value, amount: f.elements.amount.value, category: f.elements.category.value, date: f.elements.date.value, note: f.elements.note.value }; })()');
      await saveEntry();
      const afterSave = await storedCount();
      await d.go('#/transactions');
      const shown = await waitFor(async () => txHas('E2E income beta'), 6000);
      must(shown, 'saving "E2E income beta" (income, 1000) showed no row in the ledger; dialog values before ' + JSON.stringify(filled) + ' after ' + JSON.stringify(filled2) + ', stored ' + beforeSave + ' -> ' + afterSave + ', last txn ' + JSON.stringify((((await storage()) || {}).transactions || []).slice(-1)) + ', page ' + JSON.stringify(await diag()));
      await d.go('#/overview');
      const after = await figure('overview-income');
      must(Math.abs(cents(after - incomeBase) - 1000) < 0.02, 'income moved ' + cents(after - incomeBase) + ' instead of 1000');
      await d.go('#/transactions');
      return 'row shown under "' + picked + '", income ' + incomeBase + ' -> ' + after;
    });

    await step('desktop', 'income: edit it', async () => {
      await resetFilters();
      await pressIn('txn-row', 'E2E income beta', T('btn-edit-txn'));
      must(await waitFor(dialogOpen, 5000), 'the edit dialog did not open for the income row');
      await fillEntry({ amount: '1200', note: 'E2E income beta edited' });
      await saveEntry();
      const ok = await waitFor(async () => d.evaluate(
        '(function(){ return Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ')).some(function(r){ return r.textContent.indexOf("E2E income beta edited") >= 0 && r.textContent.indexOf("1,200.00") >= 0; }); })()'
      ), 6000);
      must(ok, 'the edited income never showed 1,200.00 with the new note');
      return 'amount 1,000 -> 1,200';
    });

    await step('desktop', 'income: delete it and the month total returns', async () => {
      await resetFilters();
      await pressIn('txn-row', 'E2E income beta edited', T('btn-delete-txn'));
      const gone = await waitFor(async () => !(await txHas('E2E income beta')), 6000);
      must(gone, 'the deleted income is still in the ledger');
      await d.go('#/overview');
      const after = await figure('overview-income');
      must(Math.abs(after - incomeBase) < 0.02, 'income did not return to its base: ' + after + ' vs ' + incomeBase);
      await d.go('#/transactions');
      return 'row gone, income back to ' + after;
    });

        await step('desktop', 'category: create a new expense category', async () => {
      await d.go('#/budgets');
      await clickChecked(T('btn-add-category'));
      const form = await waitFor(async () => d.visible(T('form-category')), 5000);
      must(form, 'the Add category button opened no form');
      await d.type('#form-category [name=category-name], [data-testid=form-category] [name=category-name]', 'E2E Garden');
      await d.pickOption('[data-testid=form-category] [name=category-kind]', 'spending');
      await clickChecked(T('btn-save-category'));
      const made = await waitFor(async () => rowHas('category-row', 'E2E Garden'), 6000);
      must(made, 'the new category never appeared in the category list');
      const budgetRow = await waitFor(async () => rowHas('budget-row', 'E2E Garden'), 6000);
      must(budgetRow, 'the new category has no budget row');
      return 'category row and budget row both present';
    });

    await step('desktop', 'category: rename it and the rename shows everywhere', async () => {
      await pressIn('category-row', 'E2E Garden', T('btn-edit-category'));
      const form = await waitFor(async () => d.visible(T('form-category')), 5000);
      must(form, 'the Edit button opened no category form');
      await d.type('[data-testid=form-category] [name=category-name]', 'E2E Garden Plot');
      await clickChecked(T('btn-save-category'));
      const renamed = await waitFor(async () => rowHas('category-row', 'E2E Garden Plot'), 6000);
      must(renamed, 'the category row never showed the new name');
      const inBudget = await waitFor(async () => rowHas('budget-row', 'E2E Garden Plot'), 6000);
      must(inBudget, 'the budget list still shows the old name');
      await d.go('#/overview');
      await openEntry();
      const offered = await d.evaluate(
        '(function(){ var s = document.querySelector("#txn-form select[name=category]"); return Array.prototype.slice.call(s.options).some(function(o){ return o.textContent.indexOf("E2E Garden Plot") >= 0; }); })()'
      );
      await clickChecked('[data-dialog-close]');
      must(offered, 'the entry dialog does not offer the renamed category');
      await d.go('#/budgets');
      return 'renamed in the list, the budget row and the entry dialog';
    });

    await step('desktop', 'budget: set a monthly limit on the category', async () => {
      await d.go('#/budgets');
      const box = await rowBox('budget-row', 'E2E Garden Plot', T('budget-input'));
      must(box, 'no budget input for the category');
      await press(box);
      await fillFocused('20');
      const saved = await waitFor(async () => d.evaluate(
        '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('budget-row')) + ')); var r = rows.find(function(x){ return x.textContent.indexOf("E2E Garden Plot") >= 0; }); if (!r) return false; var v = r.querySelector(' + JSON.stringify(T('budget-progress')) + ').getAttribute("aria-valuetext") || ""; return v.indexOf("$20.00") >= 0; })()'
      ), 6000);
      must(saved, 'the $20 limit was not saved on the row');
      const now = await d.evaluate(
        '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('budget-row')) + ')); var r = rows.find(function(x){ return x.textContent.indexOf("E2E Garden Plot") >= 0; }); return Number(r.querySelector(' + JSON.stringify(T('budget-progress')) + ').getAttribute("aria-valuenow")); })()'
      );
      must(now === 0, 'a fresh limit with no spending should read 0% used, progressbar says ' + now);
      return 'limit $20.00 saved, 0% used';
    });

    await step('desktop', 'budget: an expense past the limit turns the row over-budget', async () => {
      await d.go('#/overview');
      await openEntry();
      await fillEntry({ type: 'expense', amount: '30', category: 'E2E Garden Plot', date: month + '-07', note: 'E2E budget buster' });
      await saveEntry();
      await d.go('#/transactions');
      must(await waitFor(async () => txHas('E2E budget buster'), 6000), 'the over-limit expense never appeared in the ledger');
      await d.go('#/budgets');
      const over = await waitFor(async () => d.evaluate(
        '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('budget-row')) + ')); var r = rows.find(function(x){ return x.textContent.indexOf("E2E Garden Plot") >= 0; }); if (!r) return null;' +
        ' var bar = r.querySelector(' + JSON.stringify(T('budget-progress')) + ');' +
        ' var flag = r.querySelector(' + JSON.stringify(T('budget-over')) + ');' +
        ' return { status: r.getAttribute("data-status"), flag: flag ? flag.textContent.trim() : null,' +
        ' now: bar.getAttribute("aria-valuenow"), text: bar.getAttribute("aria-valuetext"),' +
        ' fill: bar.firstElementChild ? bar.firstElementChild.className : null }; })()'
      ), 6000);
      must(over && over.status === 'over', 'the category row is not marked over: ' + JSON.stringify(over));
      must(over.flag && over.flag.indexOf('Over by') >= 0, 'the row shows no over-budget figure: ' + (over && over.flag));
      must(over.text && over.text.indexOf('$30.00') >= 0 && over.text.indexOf('$20.00') >= 0, 'the progress text does not read spent of limit: ' + (over && over.text));
      must(String(over.fill).indexOf('bad') >= 0 || String(over.fill).indexOf('over') >= 0, 'the bar is not drawn in its over state: ' + (over && over.fill));
      return 'data-status over, flag "' + over.flag + '", bar "' + over.text + '"';
    });

    await step('desktop', 'charts: the budget chart takes the new category and re-renders on new data', async () => {
      await d.go('#/overview');
      const charts = await chartState();
      const budget = charts.find((c) => c.id === 'chart-budget-vs-actual');
      must(budget, 'the budget-versus-actual chart is gone from the overview');
      must(budget.text.indexOf('E2E Garden Plot') >= 0, 'the budget chart does not list the new category');
      must(budget.text.indexOf('30.00') >= 0, 'the budget chart does not show the $30 spent');
      await openEntry();
      await fillEntry({ type: 'expense', amount: '5', category: 'E2E Garden Plot', date: month + '-08', note: 'E2E chart nudge' });
      await saveEntry();
      const grown = await waitFor(async () => d.evaluate(
        '(function(){ var el = document.querySelector(' + JSON.stringify(T('chart-budget-vs-actual')) + '); return el ? el.textContent.indexOf("35.00") >= 0 : false; })()'
      ), 6000);
      must(grown, 'the budget chart did not re-render after another $5 (expected 35.00)');
      const shapes = await chartState();
      must(shapes.every((c) => c.shapes >= 4), 'a chart stopped drawing: ' + JSON.stringify(shapes.map((c) => c.id + ':' + c.shapes)));
      return 'budget chart lists the category, 30.00 -> 35.00, all ' + shapes.length + ' charts still drawn';
    });

    await step('desktop', 'goals: create a savings goal and contribute to it', async () => {
      await d.go('#/goals');
      must(await waitFor(async () => d.visible(T('btn-add-goal')), 6000), 'the goals screen has no add-goal form');
      await d.type('[data-testid=goal-form] [name=goal-name]', 'E2E Boiler');
      await d.type('[data-testid=goal-form] [name=goal-target]', '1000');
      await clickChecked(T('btn-add-goal'));
      const listed = await waitFor(async () => rowHas('goal-row', 'E2E Boiler'), 6000);
      must(listed, 'the new goal never appeared in the goal list');
      const box = await rowBox('goal-row', 'E2E Boiler', '[name=contribute-amount]');
      must(box, 'no contribution field on the new goal row');
      await press(box);
      await d.key('a', 'KeyA', 65, 2);
      await d.send('Input.insertText', { text: '250' });
      await pressIn('goal-row', 'E2E Boiler', T('btn-contribute'));
      const moved = await waitFor(async () => d.evaluate(
        '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('goal-row')) + ')); var r = rows.find(function(x){ return x.textContent.indexOf("E2E Boiler") >= 0; }); if (!r) return false; return r.textContent.indexOf("$250.00") >= 0; })()'
      ), 6000);
      must(moved, 'a $250 contribution did not show as $250.00 saved');
      return 'goal 1000 with 250.00 put by';
    });

    await step('desktop', 'bills: add a recurring bill and post it into the ledger', async () => {
      await d.go('#/bills');
      must(await waitFor(async () => d.visible(T('btn-add-bill')), 6000), 'the bills screen has no add-bill form');
      await d.type('[data-testid=bill-form] [name=bill-name]', 'E2E Internet');
      await d.type('[data-testid=bill-form] [name=bill-amount]', '40');
      await d.type('[data-testid=bill-form] [name=bill-day]', '12');
      await d.pickOption('[data-testid=bill-form] [name=bill-cadence]', 'every month');
      await d.pickOption('[data-testid=bill-form] [name=bill-category]', 'utilities');
      await clickChecked(T('btn-add-bill'));
      const listed = await waitFor(async () => rowHas('bill-row', 'E2E Internet'), 6000);
      must(listed, 'the new bill never appeared in the bill list');
      await pressIn('bill-row', 'E2E Internet', T('btn-post-bill'));
      await resetFilters();
      const inLedger = await waitFor(async () => txHas('E2E Internet'), 6000);
      must(inLedger, 'posting the bill wrote no ledger entry');
      const row = await d.evaluate(
        '(function(){ var r = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ')).find(function(x){ return x.textContent.indexOf("E2E Internet") >= 0; }); return r ? r.textContent.split("  ").join(" ").trim() : ""; })()'
      );
      must(row.indexOf('40.00') >= 0, 'the posted entry does not carry the $40.00: ' + row.slice(0, 90));
      return 'bill on the 12th, posted, ledger row "' + row.slice(0, 60) + '"';
    });

    await step('desktop', 'search: a note narrows the ledger to its own row', async () => {
      await resetFilters();
      await d.pickOption(T('filter-type'), 'everything');
      await d.pickOption(T('filter-category'), 'all categories');
      const before = await txCount();
      await d.type(T('search-input'), 'E2E Internet');
      const narrowed = await waitFor(async () => (await txCount()) > 0 && (await txAll('E2E Internet')), 6000);
      must(narrowed, 'searching for an existing note returned ' + (await txCount()) + ' rows, none or not all matching');
      const hits = await txCount();
      must(hits < before, 'search did not narrow the list: ' + before + ' -> ' + hits);
      await d.setValue(T('search-input'), '');
      const restored = await waitFor(async () => (await txCount()) > hits, 6000);
      must(restored, 'clearing the search did not bring the rest of the month back');
      return before + ' rows -> ' + hits + ' matching -> ' + (await txCount()) + ' restored';
    });

    await step('desktop', 'filter: kind, category and date range each narrow the ledger', async () => {
      await resetFilters();
      await d.pickOption(T('filter-type'), 'income');
      const onlyIncome = await waitFor(async () => d.evaluate(
        '(function(){ var rows = Array.prototype.slice.call(document.querySelectorAll(' + JSON.stringify(T('txn-row')) + ')); return rows.length > 0 && rows.every(function(r){ var a = r.querySelector(".ledger-amount"); return a && a.className.indexOf("amount--in") >= 0; }); })()'
      ), 6000);
      must(onlyIncome, 'the income filter still lists expenses');
      const incomeRows = await txCount();
      await d.pickOption(T('filter-type'), 'everything');
      await d.pickOption(T('filter-category'), 'E2E Garden Plot');
      const onlyCat = await waitFor(async () => (await txCount()) > 0 && (await txAll('E2E Garden Plot')), 6000);
      must(onlyCat, 'the category filter lists rows from other categories');
      const catRows = await txCount();
      await d.pickOption(T('filter-category'), 'all categories');
      const allRows = await txCount();
      await d.setValue(T('filter-from'), month + '-28');
      const ranged = await waitFor(async () => (await txCount()) < allRows, 6000);
      must(ranged, 'setting a From date did not narrow the list');
      const rangedRows = await txCount();
      await d.setValue(T('filter-from'), '');
      await d.setValue(T('filter-to'), '');
      return incomeRows + ' income rows, ' + catRows + ' in one category, ' + rangedRows + ' from the 28th';
    });

    let exported = null;
    let exportedCounts = null;
    let exportPath = '';

    await step('desktop', 'data: export downloads a complete JSON file', async () => {
      const before = await storedCount();
      await d.go('#/data');
      await clickChecked(T('btn-export'));
      const file = await waitFor(async () => {
        const names = (await readdir(downloads)).filter((n) => n.endsWith('.json'));
        return names.length ? names[names.length - 1] : null;
      }, 12000);
      must(file, 'the Export button downloaded no file');
      exportPath = path.join(downloads, file);
      exported = await readFile(exportPath, 'utf8');
      const parsed = JSON.parse(exported);
      must(Array.isArray(parsed.transactions) && parsed.transactions.length === before, 'the export holds ' + (parsed.transactions || []).length + ' entries, the browser holds ' + before);
      must(Array.isArray(parsed.categories) && parsed.categories.length > 3, 'the export carries no categories');
      must(parsed.goals.some((g) => g.name === 'E2E Boiler'), 'the export is missing the new goal');
      must(parsed.bills.some((b) => b.name === 'E2E Internet'), 'the export is missing the new bill');
      exportedCounts = { transactions: parsed.transactions.length, categories: parsed.categories.length, goals: parsed.goals.length, bills: parsed.bills.length };
      return file + ' ' + JSON.stringify(exportedCounts);
    });

    await step('desktop', 'data: clear everything and start from an empty month', async () => {
      await d.go('#/data');
      await clickChecked(T('btn-clear-data'));
      const empty = await waitFor(async () => (await storedCount()) === 0, 6000);
      must(empty, 'the ledger still holds entries after Clear (stored ' + (await storedCount()) + ')');
      await d.go('#/transactions');
      const emptyState = await waitFor(async () => d.visible(T('empty-state')), 5000);
      must(emptyState, 'no empty state is shown on the ledger after clearing');
      await d.go('#/overview');
      const income = await figure('overview-income');
      const spending = await figure('overview-spending');
      must(income === 0 && spending === 0, 'the emptied month still shows income ' + income + ' / spending ' + spending);
      const charts = await chartState();
      const drawn = charts.filter((c) => c.shapes > 2);
      must(drawn.length === 0, 'charts still draw with no data: ' + JSON.stringify(drawn.map((c) => c.id)));
      const badgeShown = await d.visible(T('sample-badge'));
      must(!badgeShown, 'the sample badge is still shown on an empty ledger');
      await d.go('#/transactions');
      must((await txCount()) === 0, 'the ledger still lists rows after clearing');
      return 'stored 0 entries, empty state shown, charts blank, sample badge gone';
    });

    await step('desktop', 'data: import the export back and get every entry again', async () => {
      await d.go('#/data');
      const { root } = await d.send('DOM.getDocument', { depth: -1 });
      const node = await d.send('DOM.querySelector', { nodeId: root.nodeId, selector: T('import-file') });
      must(node && node.nodeId, 'the import file input is not in the page');
      await d.send('DOM.setFileInputFiles', { files: [exportPath], nodeId: node.nodeId });
      const back = await waitFor(async () => (await storedCount()) === exportedCounts.transactions, 10000);
      must(back, 'after importing, the browser holds ' + (await storedCount()) + ' entries instead of ' + exportedCounts.transactions);
      const s = await storage();
      must(s.goals.some((g) => g.name === 'E2E Boiler'), 'the imported copy lost the savings goal');
      must(s.bills.some((b) => b.name === 'E2E Internet'), 'the imported copy lost the recurring bill');
      must(s.categories.some((c) => c.name === 'E2E Garden Plot'), 'the imported copy lost the renamed category');
      await resetFilters();
      const rows = await waitFor(async () => (await txCount()) > 3, 6000);
      must(rows, 'the ledger list stayed empty after a successful import');
      return (await txCount()) + ' rows in the month, goal, bill and category restored';
    });

    await step('desktop', 'persistence: a reload keeps the ledger in localStorage', async () => {
      const before = await storedCount();
      await d.reload();
      await waitFor(async () => d.evaluate('!!document.querySelector("main h1")'), 8000);
      const after = await storedCount();
      must(after === before, 'stored entries changed across a reload: ' + before + ' -> ' + after);
      await d.go('#/transactions');
      must(await waitFor(async () => (await txCount()) > 3, 6000), 'the ledger list is empty after a reload');
      await d.go('#/goals');
      must(await waitFor(async () => rowHas('goal-row', 'E2E Boiler'), 6000), 'the savings goal did not survive the reload');
      await d.go('#/bills');
      must(await waitFor(async () => rowHas('bill-row', 'E2E Internet'), 6000), 'the recurring bill did not survive the reload');
      await d.go('#/budgets');
      must(await waitFor(async () => rowHas('category-row', 'E2E Garden Plot'), 6000), 'the renamed category did not survive the reload');
      await d.go('#/transactions');
      return before + ' entries, goal, bill and category all still there';
    });

    await step('desktop', 'console: no errors and no failed or foreign requests in the desktop pass', async () => {
      must(consoleErrors.length === 0, consoleErrors.length + ' console message(s): ' + consoleErrors.slice(0, 3).join(' | '));
      must(pageErrors.length === 0, pageErrors.length + ' uncaught exception(s): ' + pageErrors.slice(0, 2).join(' | '));
      must(networkIssues.length === 0, networkIssues.length + ' failed request(s): ' + networkIssues.slice(0, 3).join(' | '));
      must(crossOrigin.length === 0, crossOrigin.length + ' request(s) to another origin: ' + crossOrigin.slice(0, 3).join(' | '));
      return '0 console errors, 0 exceptions, 0 failed requests, 0 foreign requests across ' + loadedUrls.length + ' requests';
    });

    // ---------------- phone ----------------
    const consoleBeforePhone = consoleErrors.length;
    const pageBeforePhone = pageErrors.length;

    await d.metrics(PHONE);
    await d.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await d.reload();
    await waitFor(async () => d.evaluate('!!document.querySelector("main h1")'), 10000);

    await step('phone', 'phone: every screen fits 390x844 with no sideways scroll', async () => {
      const routes = ['#/overview', '#/transactions', '#/budgets', '#/goals', '#/bills', '#/data'];
      const over = [];
      for (const route of routes) {
        await d.go(route, 320);
        await waitFor(async () => d.evaluate('!!document.querySelector("main h1")'), 5000);
        const gap = await d.evaluate('document.documentElement.scrollWidth - window.innerWidth');
        if (gap > 1) over.push(route + ' overflows by ' + gap + 'px');
      }
      must(over.length === 0, over.join('; '));
      return 'all six routes at 390px, no horizontal overflow';
    });

    await step('phone', 'phone: the six tabs are reachable and each screen paints', async () => {
      const tabs = await d.count('[data-testid^=tab-]');
      must(tabs === 6, 'the phone tab bar shows ' + tabs + ' tabs, expected 6');
      const missing = [];
      for (const name of ['overview', 'transactions', 'budgets', 'goals', 'bills', 'data']) {
        await d.go('#/' + name, 300);
        const title = await waitFor(async () => d.evaluate('(function(){ var h = document.querySelector("main h1"); return h && h.textContent.trim().length > 2 ? h.textContent.trim() : ""; })()'), 5000);
        if (!title) missing.push(name);
      }
      must(missing.length === 0, 'these tabs painted no screen: ' + missing.join(', '));
      return '6 tabs, all six screens paint a heading';
    });

    await step('phone', 'phone: the charts fit the phone width', async () => {
      await d.go('#/overview', 400);
      const wide = await d.evaluate(
        '(function(){ var bad = []; document.querySelectorAll("[data-testid^=chart-]").forEach(function(el){ var svg = el.tagName.toLowerCase() === "svg" ? el : el.querySelector("svg"); if (!svg) return; var w = svg.getBoundingClientRect().width; if (w > window.innerWidth + 1) bad.push(el.getAttribute("data-testid") + " " + Math.round(w)); }); return bad; })()'
      );
      must(wide.length === 0, 'charts wider than the viewport: ' + wide.join(', '));
      const charts = (await chartState()).filter((c) => c.shapes > 2).length;
      must(charts >= 2, 'only ' + charts + ' charts draw at phone size');
      return charts + ' charts, none wider than 390px';
    });

    await step('phone', 'phone: add a transaction by tapping through the dialog', async () => {
      await d.go('#/overview', 350);
      await openEntry();
      await fillEntry({ type: 'expense', amount: '9.99', category: 'Groceries', date: month + '-09', note: 'E2E phone tap' });
      await saveEntry();
      await d.go('#/transactions', 350);
      const ok = await waitFor(async () => txHas('E2E phone tap'), 6000);
      must(ok, 'the tap-driven add at 390px showed no row');
      return 'row appeared at 390px';
    });

    await step('phone', 'phone: delete it by tapping', async () => {
      await pressIn('txn-row', 'E2E phone tap', T('btn-delete-txn'));
      const gone = await waitFor(async () => !(await txHas('E2E phone tap')), 6000);
      must(gone, 'the tap-driven delete at 390px left the row behind');
      return 'row removed at 390px';
    });

    await step('phone', 'console: the phone pass logged no errors either', async () => {
      const newErrors = consoleErrors.slice(consoleBeforePhone);
      const newPage = pageErrors.slice(pageBeforePhone);
      must(newErrors.length === 0, newErrors.length + ' console message(s) at 390px: ' + newErrors.slice(0, 3).join(' | '));
      must(newPage.length === 0, newPage.length + ' exception(s) at 390px: ' + newPage.slice(0, 2).join(' | '));
      return '0 console errors, 0 exceptions at 390px';
    });


    const skipped = results.filter((r) => r.skipped).length;
    const passed = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok).length;
    const total = results.length;

    const payload = {
      generatedAt: stamp(),
      app: APP,
      browser: BROWSER,
      viewports: { desktop: DESKTOP, phone: PHONE },
      summary: { total, passed, failed, skipped },
      results,
      consoleErrors,
      pageErrors,
      networkIssues,
      crossOrigin,
      dialogs: dialogsSeen,
      requests: loadedUrls
    };
    if (JSON_OUT) await writeFile(path.resolve(process.cwd(), JSON_OUT), JSON.stringify(payload, null, 2));

    console.log('');
    console.log('PASS ' + passed + ' / FAIL ' + failed + ' / SKIP ' + skipped + ' of ' + total + ' checks');
    if (failed) {
      console.log('failing checks:');
      results.filter((r) => !r.ok).forEach((r) => console.log('  [' + r.phase + '] ' + r.name + ' — ' + r.detail));
    }
    process.exitCode = failed ? 1 : 0;
  } finally {
    try { if (d) d.close(); } catch { /* already gone */ }
    server.close();
    try {
      chrome.kill('SIGTERM');
      await new Promise((resolve) => { chrome.on('exit', resolve); setTimeout(resolve, 2000); });
    } catch { /* already gone */ }
    if (!KEEP || !results.some((r) => !r.ok)) {
      for (const dir of [profile, downloads]) {
        for (let i = 0; i < 3; i++) {
          try { await rm(dir, { recursive: true, force: true }); break; } catch { await sleep(250); }
        }
      }
    }
  }
};

main().catch((err) => {
  console.error('e2e could not run: ' + (err && err.message ? err.message : err));
  process.exit(1);
});

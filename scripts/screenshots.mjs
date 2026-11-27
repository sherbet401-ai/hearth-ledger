#!/usr/bin/env node
// scripts/screenshots.mjs — take the entry's screenshots from the site's own code.
//
// It serves app/ (the kit's serve.ts when it sits at the repo root, otherwise a small static
// server of its own), launches a headless Chromium resolved at a fixed absolute path, drives the
// app through its own controls (load the sample data, open each screen), and writes the PNG set
// into screenshots/. Nothing here is composited, cropped from a design file or borrowed: every
// pixel comes from the app rendering in the browser.
//
// The kit's limits (RULES.txt line 20) are asserted before the tool exits 0: 3 to 4 images, a whole
// PNG or JPEG each, at most 256 KiB, long side at most 1280, short side at least 360. A file over a
// limit fails the run; nothing over-limit is ever left in screenshots/.
//
//   node scripts/screenshots.mjs                    capture into screenshots/
//   node scripts/screenshots.mjs --twice            capture twice, prove the bytes are identical
//   node scripts/screenshots.mjs --check            only validate screenshots/ (capture nothing)
//   node scripts/screenshots.mjs --app DIR --out DIR   another static site (how this tool is tested)
//   node scripts/screenshots.mjs --base-url URL     use a server already running
//   node scripts/screenshots.mjs --probe            open every screen, name the hooks found, capture nothing
//   node scripts/screenshots.mjs --view goals --eval '<js>'   run one expression on a screen and print it
//
// Node 22, standard library only. No dependencies, no headless-driver package.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');

// RULES.txt line 20, verbatim in numbers.
const LIMIT = {
  minFiles: 3,
  maxFiles: 4,
  maxBytes: 262144,
  maxLong: 1280,
  minShort: 360,
  maxNameChars: 128,
};

// The clock every shot is taken against, so two runs render the same month. Mid-month of the
// sample data's month, at a plausible household hour.
const SHOT_CLOCK = process.env.SHOTS_CLOCK ?? '2026-11-18T09:30:00Z';

// Who owns the hook a shot is missing, so a failure names the file to fix rather than the symptom.
const OWNER = {
  '[data-testid=btn-load-sample]': 'w4 app/index.html (sample-data control)',
  '[data-testid=btn-clear-data]': 'w4 app/index.html (sample-data control)',
  '[data-testid=nav-overview]': 'w4 app/index.html (nav)',
  '[data-testid=nav-transactions]': 'w4 app/index.html (nav)',
  '[data-testid=nav-budgets]': 'w4 app/index.html (nav)',
  '[data-testid=nav-goals]': 'w4 app/index.html (nav)',
  '[data-testid=nav-bills]': 'w4 app/index.html (nav)',
  '[data-testid=view-overview]': 'w4 app/js/app.js (view root)',
  '[data-testid=transaction-row]': 'w5 app/js/transactions.js',
  '[data-testid=budget-row]': 'w6 app/js/budgets.js',
  '[data-testid^=chart-]': 'w6 app/js/charts.js',
  '[data-testid=goal-row]': 'w7 app/js/goals.js',
  '[data-testid=bill-row]': 'w7 app/js/bills.js',
};

// One shot per thing a household needs to see, in the order the dossier shows them: the cover is
// the first by name.
const SHOTS = [
  {
    file: '1-overview.png',
    view: 'overview',
    width: 1280,
    height: 800,
    cover: true,
    need: [
      ['[data-testid^=chart-]', 'svg[data-chart]', 'svg.chart', 'svg[role=img]'],
      ['[data-testid=budget-row]', '[data-testid=budget-panel]', '[role=progressbar]', 'progress'],
    ],
    why: 'cover: the month at a glance, its chart and budget progress',
  },
  {
    file: '2-transactions-budgets.png',
    view: 'transactions',
    width: 1280,
    height: 800,
    need: [
      ['[data-testid=transaction-row]', '[data-testid^=transaction-]', '[data-testid^=txn-]', 'tr[data-id]'],
      ['[data-testid=budget-row]', '[data-testid=budget-panel]', '[role=progressbar]', 'progress'],
    ],
    why: 'the ledger with its filters, beside per-category budget progress',
  },
  {
    file: '3-goals-saving.png',
    view: 'goals',
    width: 1280,
    height: 800,
    need: [['[data-testid=goal-row]', '[data-testid^=goal-]', '[data-testid=goal-list]']],
    why: 'savings goals and the recurring bills that feed the ledger',
  },
  {
    file: '4-phone-overview.png',
    view: 'overview',
    width: 390,
    height: 844,
    navWidth: 1280,
    navHeight: 800,
    phone: true,
    need: ['[data-testid^=chart-]'],
    why: 'the phone layout, 390 x 844',
  },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function fail(message) {
  const error = new Error(message);
  error.isRunFailure = true;
  return error;
}

// ---------------------------------------------------------------- static server

function startStaticServer(root, port) {
  const server = createServer((request, response) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    } catch {
      response.writeHead(400).end('bad request');
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = resolve(join(root, normalize(pathname)));
    if (file !== root && !file.startsWith(root + sep)) {
      response.writeHead(403).end('forbidden');
      return;
    }
    let size;
    try {
      const stats = statSync(file);
      if (!stats.isFile()) throw new Error('not a file');
      size = stats.size;
    } catch {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': size,
      'cache-control': 'no-store',
    });
    const chunk = readFileSync(file);
    response.end(chunk);
  });
  return new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => ready({ server, port: server.address().port }));
  });
}

async function freePort() {
  const probe = createServer();
  const port = await new Promise((ready, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => ready(probe.address().port));
  });
  await new Promise((done) => probe.close(done));
  return port;
}

async function waitForHttp(url, timeoutMs) {
  const started = Date.now();
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - started > timeoutMs) throw fail('the static server never answered on ' + url);
    await sleep(100);
  }
}

// ---------------------------------------------------------------- Chromium

// A fixed absolute path, never a PATH lookup and never a shell: the entry must resolve the same
// browser on every machine and the kit forbids an environment-derived command name.
const CHROME_CANDIDATES = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/opt/google/chrome/chrome',
  '/opt/chromium/chrome',
  '/opt/chromium.org/chromium/chrome',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

function resolveChrome() {
  const override = process.env.SHOTS_CHROME;
  const candidates = override ? [override] : CHROME_CANDIDATES;
  for (const candidate of candidates) {
    if (!candidate.startsWith('/')) {
      throw fail('SHOTS_CHROME must be an absolute path, got ' + JSON.stringify(candidate));
    }
    try {
      accessSync(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // try the next one
    }
  }
  throw fail(
    'no Chromium at a fixed absolute path: looked for ' + candidates.join(', ') +
      '; set SHOTS_CHROME to the absolute path of a browser',
  );
}

function launchChrome(chromePath, profileDir, width, height) {
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-color-profile=srgb',
    '--force-device-scale-factor=1',
    '--font-render-hinting=none',
    '--disable-lcd-text',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--disable-breakpad',
    '--no-first-run',
    '--no-default-browser-check',
    '--metrics-recording-only',
    '--mute-audio',
    '--user-data-dir=' + profileDir,
    '--window-size=' + width + ',' + height,
    '--remote-debugging-port=0',
    'about:blank',
  ];
  return spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
}

async function chromeEndpoints(profileDir) {
  const activePortFile = join(profileDir, 'DevToolsActivePort');
  const started = Date.now();
  while (!existsSync(activePortFile)) {
    if (Date.now() - started > 25000) throw fail('Chromium never wrote ' + activePortFile);
    await sleep(80);
  }
  const [port] = readFileSync(activePortFile, 'utf8').split('\n');
  if (!port) throw fail('Chromium wrote no debug port');
  const listUrl = 'http://127.0.0.1:' + port + '/json/list';
  await waitForHttp('http://127.0.0.1:' + port + '/json/version', 15000);
  const targets = await (await fetch(listUrl)).json();
  const page = targets.find((target) => target.type === 'page');
  if (!page || !page.webSocketDebuggerUrl) throw fail('Chromium opened no page target');
  return { port, wsUrl: page.webSocketDebuggerUrl };
}

// ---------------------------------------------------------------- DevTools protocol

class CDP {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener('message', (event) => this.onMessage(event.data));
    socket.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) reject(fail('the browser connection closed'));
      this.pending.clear();
    });
  }

  static async connect(wsUrl) {
    const socket = new WebSocket(wsUrl);
    await new Promise((ready, reject) => {
      socket.addEventListener('open', ready, { once: true });
      socket.addEventListener('error', () => reject(fail('cannot connect to ' + wsUrl)), { once: true });
    });
    return new CDP(socket);
  }

  onMessage(raw) {
    let message;
    try {
      message = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      if (message.error) waiting.reject(fail(waiting.method + ': ' + message.error.message));
      else waiting.ready(message.result);
      return;
    }
    const handlers = this.listeners.get(message.method);
    if (handlers) for (const handler of [...handlers]) handler(message.params ?? {});
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((ready, reject) => {
      this.pending.set(id, { ready, reject, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
    return () => this.listeners.get(method)?.delete(handler);
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // already gone
    }
  }
}

// ---------------------------------------------------------------- driving the page

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
    throw fail('the page threw while ' + expression.slice(0, 80) + ': ' + detail);
  }
  return result.result?.value;
}

async function waitFor(cdp, expression, label, timeoutMs = 15000) {
  const started = Date.now();
  for (;;) {
    let value;
    try {
      value = await evaluate(cdp, expression);
    } catch {
      value = false;
    }
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw fail('timed out waiting for ' + label);
    await sleep(100);
  }
}

async function firstSelector(cdp, candidates) {
  for (const selector of candidates) {
    if (await evaluate(cdp, '!!document.querySelector(' + JSON.stringify(selector) + ')')) return selector;
  }
  return null;
}

async function clickSelector(cdp, selector, label) {
  const box = await evaluate(
    cdp,
    '(function(){var el=document.querySelector(' + JSON.stringify(selector) + ');' +
      'if(!el) return null; el.scrollIntoView({block:"center",inline:"center"});' +
      'var r=el.getBoundingClientRect();' +
      'return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};})()',
  );
  if (!box || box.w < 1 || box.h < 1) throw fail('cannot click ' + label + ' (' + selector + '): it has no hit area');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
}

// Two frames, the fonts, and a short quiet period: the app's last render is on screen before the
// pixels are taken. Nothing time-based is left running (the injected style kills animation).
async function settle(cdp) {
  await evaluate(
    cdp,
    'new Promise(function(done){' +
      'var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();' +
      'fonts.then(function(){ requestAnimationFrame(function(){ requestAnimationFrame(function(){' +
      'setTimeout(done, 80); }); }); }); })',
  );
  await evaluate(cdp, 'document.activeElement && document.activeElement.blur ? (document.activeElement.blur(), true) : true');
}

async function setViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: width,
    screenHeight: height,
  });
}

// The freeze script: one fixed clock (so the site renders the same month on every run) and a style
// that stops animation and the caret, neither of which is part of a screenshot's content.
function freezeScript(clockIso) {
  return [
    '(function(){',
    '  var FIXED = Date.parse(' + JSON.stringify(clockIso) + ');',
    '  var RealDate = Date;',
    '  function FixedDate() {',
    '    if (!(this instanceof FixedDate)) return new RealDate(FIXED).toString();',
    '    if (arguments.length === 0) return new RealDate(FIXED);',
    '    if (arguments.length === 1) return new RealDate(arguments[0]);',
    '    return new RealDate(arguments[0], arguments[1], arguments.length > 2 ? arguments[2] : 1,',
    '      arguments.length > 3 ? arguments[3] : 0, arguments.length > 4 ? arguments[4] : 0,',
    '      arguments.length > 5 ? arguments[5] : 0, arguments.length > 6 ? arguments[6] : 0);',
    '  }',
    '  FixedDate.prototype = RealDate.prototype;',
    '  FixedDate.now = function () { return FIXED; };',
    '  FixedDate.parse = RealDate.parse;',
    '  FixedDate.UTC = RealDate.UTC;',
    '  try { Object.defineProperty(FixedDate, "name", { value: "Date" }); } catch (e) {}',
    '  window.Date = FixedDate;',
    '  var css = "*,*::before,*::after{animation:none!important;transition:none!important;" +',
    '    "caret-color:transparent!important}html{scroll-behavior:auto!important}";',
    '  var add = function () {',
    '    if (!document.head || document.getElementById("shots-freeze")) return;',
    '    var style = document.createElement("style");',
    '    style.id = "shots-freeze";',
    '    style.textContent = css;',
    '    document.head.appendChild(style);',
    '  };',
    '  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add);',
    '  add();',
    '})();',
  ].join('\n');
}


// When the shell names its nav with no test hook, the nav is still the app's own code: find the
// control by the words a household screen carries, mark it, then click it with a real mouse event.
const VIEW_WORDS = {
  overview: 'overview|dashboard|summary|home',
  transactions: 'transactions?|ledger|activity|spending log',
  budgets: 'budgets?|categories',
  goals: 'goals?|savings goals?',
  bills: 'bills?|recurring',
  sampleLoader: 'load sample|sample data|try (a|the) sample|demo data|example data|see it with',
};

async function clickByWords(cdp, view) {
  const expression =
    '(function(){' +
    'var view = ' + JSON.stringify(view) + ';' +
    'var words = new RegExp(' + JSON.stringify(VIEW_WORDS[view]) + ', "i");' +
    'var scope = view === "sampleLoader" ? "button, a, [role=button], input[type=button]"' +
      ' : "header a, header button, nav a, nav button, [role=tab], [role=link], aside a, aside button";' +
    'var nodes = Array.prototype.slice.call(document.querySelectorAll(scope));' +
    'for (var i = 0; i < nodes.length; i++) {' +
    '  var label = (nodes[i].textContent || "").trim();' +
    '  if (!label || label.length > 40 || !words.test(label)) continue;' +
    '  var box = nodes[i].getBoundingClientRect();' +
    '  if (box.width < 4 || box.height < 4) continue;' +
    '  nodes[i].setAttribute("data-shots-pick", "1");' +
    '  return label;' +
    '}' +
    'return null;})()';
  const label = await evaluate(cdp, expression);
  if (!label) return null;
  await clickSelector(cdp, '[data-shots-pick="1"]', view + ' nav (by its label "' + label + '")');
  await evaluate(cdp, 'var el = document.querySelector("[data-shots-pick]"); if (el) el.removeAttribute("data-shots-pick"); true');
  return label;
}

const VIEWS = ['overview', 'transactions', 'budgets', 'goals', 'bills'];

async function gotoScreen(cdp, view) {
  const viewHook = '[data-testid=view-' + view + ']';
  const already = await evaluate(cdp, '!!document.querySelector(' + JSON.stringify(viewHook) + ')');
  if (already) {
    await settle(cdp);
    return 'already showing';
  }
  const navHook = await firstSelector(cdp, [
    '[data-testid=nav-' + view + ']',
    'nav a[href="#/' + view + '"]',
    'a[href="#/' + view + '"]',
    'a[href$="/' + view + '"]',
  ]);
  if (navHook) {
    await clickSelector(cdp, navHook, view + ' nav');
  } else if (await clickByWords(cdp, view)) {
    // clicked by its own label
  } else {
    await evaluate(cdp, 'location.hash = ' + JSON.stringify('#/' + view));
  }
  const shown = await firstSelector(cdp, [viewHook]);
  if (!shown) {
    // The app may name its screen roots differently; fall back to a landmark that the brief fixes.
    const fallback = {
      overview: '[data-testid=view-overview], [data-testid^=overview-], main',
      transactions: '[data-testid=transaction-row], [data-testid^=transaction-], [data-testid^=txn-], tr[data-id]',
      budgets: '[data-testid=budget-row], [data-testid=budget-panel], [role=progressbar]',
      goals: '[data-testid=goal-row], [data-testid^=goal-]',
      bills: '[data-testid=bill-row], [data-testid^=bill-]',
    }[view];
    if (fallback) await waitFor(cdp, '!!document.querySelector(' + JSON.stringify(fallback) + ')', view + ' content', 12000);
  } else {
    await waitFor(cdp, '!!document.querySelector(' + JSON.stringify(shown) + ')', view + ' view');
  }
  await settle(cdp);
  return navHook ? 'clicked ' + navHook : 'reached ' + view;
}

// What proves the app holds a household's figures: rows on the ledger screen. A stored preference
// key proves nothing (the shell keeps one), so the check is the rendered ledger, not localStorage.
const LEDGER_ROWS = [
  '[data-testid=transaction-row]',
  '[data-testid^=transaction-]',
  '[data-testid^=txn-]',
  'tr[data-id]',
];

async function ledgerRowSelector(cdp) {
  for (const selector of LEDGER_ROWS) {
    if (await countRows(cdp, selector)) return selector;
  }
  return null;
}

async function seedSampleData(cdp) {
  const already = await ledgerRowSelector(cdp);
  if (already) return 'the ledger already showed rows (' + already + ')';

  // Reloading is the fresh-copy control; loading is the first-time one. Either way the click is the
  // app's own button, so the sample data is the app's own sample data.
  // The banner mounts a beat after the shell; give the app its moment before calling it absent.
  let waitingForControl = null;
  for (let attempt = 0; attempt < 20 && !waitingForControl; attempt += 1) {
    waitingForControl = await firstSelector(cdp, ['[data-testid=btn-reload-sample]', '[data-testid=btn-load-sample]']);
    if (!waitingForControl) await sleep(100);
  }
  const control = await firstSelector(cdp, [
    '[data-testid=btn-reload-sample]',
    '[data-testid=reload-sample]',
    '[data-testid=btn-load-sample]',
    '[data-testid=load-sample]',
    '[data-testid=sample-load]',
  ]);
  let clicked = control;
  if (clicked) {
    await clickSelector(cdp, clicked, 'load the sample data');
  } else {
    const label = await clickByWords(cdp, 'sampleLoader');
    if (!label) {
      throw fail(
        'the ledger is empty and the app offers no sample control: add [data-testid=btn-load-sample] (owner: ' +
          (OWNER['[data-testid=btn-load-sample]'] ?? 'the shell') + ')',
      );
    }
    clicked = 'the "' + label + '" control';
  }
  await settle(cdp);

  // The click is not proof: the ledger has to show the rows afterwards.
  const started = Date.now();
  for (;;) {
    await gotoScreen(cdp, 'transactions');
    const rows = await ledgerRowSelector(cdp);
    if (rows) return 'loaded the sample data through ' + clicked + ', then ' + rows + ' on the ledger';
    if (Date.now() - started > 10000) {
      throw fail('clicking ' + clicked + ' left the ledger empty: the sample data did not load');
    }
    await sleep(200);
  }
}

async function countRows(cdp, selector) {
  return evaluate(cdp, 'document.querySelectorAll(' + JSON.stringify(selector) + ').length');
}

async function assertShotContent(cdp, shot) {
  const missing = [];
  for (const group of shot.need) {
    const choices = Array.isArray(group) ? group : [group];
    let found = false;
    for (const selector of choices) {
      if (await evaluate(cdp, '!!document.querySelector(' + JSON.stringify(selector) + ')')) {
        found = true;
        break;
      }
    }
    if (!found) missing.push({ choices, owner: OWNER[choices[0]] ?? choices[0] });
  }
  if (missing.length) {
    throw fail(
      'shot ' + shot.file + ' (' + shot.why + ') is missing ' +
        missing.map((item) => item.choices.join(' or ')).join('; ') + ' — owner: ' +
        missing.map((item) => item.owner).join('; '),
    );
  }
}


// A screenshot of a blank shell would still pass the byte and size limits, so the frame is checked
// for content first: real figures and labels on screen, not a placeholder or an empty state.
async function assertPageHasContent(cdp, shot) {
  const text = await evaluate(cdp, '(document.body.innerText || "").trim()');
  if (text.length < 180) {
    throw fail('shot ' + shot.file + ' renders only ' + text.length + ' characters of text: the screen looks empty');
  }
  const labels = await evaluate(
    cdp,
    'Array.prototype.filter.call(document.querySelectorAll("body *"), function (el) {' +
      'return el.children.length === 0 && (el.textContent || "").trim().length > 1 &&' +
      'el.getBoundingClientRect().width > 0; }).length',
  );
  if (labels < 8) throw fail('shot ' + shot.file + ' has only ' + labels + ' visible labels: the screen looks empty');
}

// A screen that scrolls sideways at phone width is broken on a phone, and the shot would show it.
async function assertFitsWidth(cdp, shot) {
  const metrics = await evaluate(
    cdp,
    'JSON.stringify({inner: innerWidth, scroll: document.documentElement.scrollWidth})',
  );
  const { inner, scroll } = JSON.parse(metrics);
  if (scroll > inner + 1) {
    throw fail('shot ' + shot.file + ' scrolls sideways: content is ' + scroll + 'px wide in a ' + inner + 'px viewport');
  }
  if (shot.phone) {
    const narrow = await evaluate(cdp, 'matchMedia("(max-width: 760px)").matches');
    if (!narrow) throw fail('shot ' + shot.file + ' was meant to show the phone layout, but no narrow-width rule applied at ' + inner + 'px');
  }
}

// ---------------------------------------------------------------- capture

async function capturePng(cdp) {
  const result = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
    optimizeForSpeed: false,
  });
  return Buffer.from(result.data, 'base64');
}

async function captureJpeg(cdp, quality) {
  const result = await cdp.send('Page.captureScreenshot', {
    format: 'jpeg',
    quality,
    fromSurface: true,
    captureBeyondViewport: false,
    optimizeForSpeed: false,
  });
  return Buffer.from(result.data, 'base64');
}

// A PNG of a full screen can pass 256 KiB. Keep the PNG when it fits; otherwise take the same frame
// again as a JPEG at falling quality, and fail rather than ship anything over the kit's cap.
async function fitToLimit(cdp, shot) {
  const png = await capturePng(cdp);
  if (png.length <= LIMIT.maxBytes) return { buffer: png, format: 'png' };
  for (const quality of [88, 78, 68, 58]) {
    const jpeg = await captureJpeg(cdp, quality);
    if (jpeg.length <= LIMIT.maxBytes) return { buffer: jpeg, format: 'jpeg', quality };
  }
  throw fail(
    'shot ' + shot.file + ' stays over ' + LIMIT.maxBytes + ' bytes as a PNG (' + png.length +
      ' B) and as a JPEG down to quality 58: reduce the detail on this screen or shrink the viewport',
  );
}


const PROBE_HOOKS = [
  '[data-testid=btn-load-sample]',
  '[data-testid=btn-clear-data]',
  '[data-testid=btn-reload-sample]',
  '[data-testid=transaction-row]',
  '[data-testid=budget-row]',
  '[data-testid^=chart-]',
  '[data-testid=goal-row]',
  '[data-testid=bill-row]',
];

// Before the real site lands, or after a sibling renames a hook: open every screen and say which of
// the hooks this tool drives are there, without capturing anything.
async function probePass(cdp, origin) {
  const pageErrors = [];
  cdp.on('Runtime.exceptionThrown', (event) => {
    const detail = event.exceptionDetails?.exception?.description ?? event.exceptionDetails?.text ?? 'error';
    pageErrors.push(detail.split('\n')[0]);
  });
  cdp.on('Runtime.consoleAPICalled', (event) => {
    if (event.type !== 'error' && event.type !== 'warning') return;
    const text = (event.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' ');
    if (text) pageErrors.push(event.type + ': ' + text.slice(0, 200));
  });
  await cdp.send('Page.navigate', { url: origin + '/index.html' });
  await waitFor(cdp, 'document.readyState === "complete"', 'the app to load');
  await settle(cdp);
  cdp.on('Runtime.exceptionThrown', () => {});
  let seedNote;
  try {
    seedNote = await seedSampleData(cdp);
  } catch (error) {
    seedNote = 'FAILED: ' + error.message;
  }
  console.log('  sample data: ' + seedNote);
  for (const view of VIEWS) {
    let reached = 'reached';
    try {
      reached = await gotoScreen(cdp, view);
    } catch (error) {
      reached = 'NOT REACHED: ' + error.message;
    }
    const found = [];
    for (const selector of PROBE_HOOKS) {
      const count = await countRows(cdp, selector);
      if (count) found.push(selector + ' x' + count);
    }
    console.log('  ' + view.padEnd(13) + reached.padEnd(46) + (found.length ? found.join(', ') : 'no hooks'));
    const says = await evaluate(cdp, '(document.body.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 220)');
    console.log('     says: ' + says);
    const layout = await evaluate(
      cdp,
      'JSON.stringify({scroll: document.documentElement.scrollHeight, content: Math.round(Math.max.apply(null, [0].concat(' +
        'Array.prototype.map.call(document.querySelectorAll("main section, main article, main > *"), function (el) {' +
        'var r = el.getBoundingClientRect(); return r.bottom + (window.scrollY || 0); })))), viewport: innerHeight})',
    );
    console.log('     layout: ' + layout);
  }
  if (pageErrors.length) {
    console.log('  page errors (' + pageErrors.length + '):');
    for (const line of [...new Set(pageErrors)].slice(0, 12)) console.log('    ' + line);
  } else {
    console.log('  page errors: none');
  }
}

// ---------------------------------------------------------------- the kit's limits

function imageInfo(buffer) {
  if (buffer.length > 33 && buffer.readUInt32BE(0) === 0x89504e47) {
    const whole = buffer.readUInt32BE(buffer.length - 8) === 0x49454e44; // "IEND" type at the tail
    return { format: 'png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), whole };
  }
  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = buffer.readUInt16BE(offset + 2);
      const isFrame =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) {
        const whole = buffer.length > 2 && buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9;
        return {
          format: 'jpeg',
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
          whole,
        };
      }
      offset += 2 + length;
    }
    return { format: 'jpeg', width: 0, height: 0, whole: false };
  }
  return { format: 'unknown', width: 0, height: 0, whole: false };
}

function shotNameProblem(name) {
  if (name.startsWith('.')) return 'name starts with a dot';
  if (name.startsWith('-')) return 'name starts with a dash';
  if (name.length > LIMIT.maxNameChars) return 'name is longer than ' + LIMIT.maxNameChars;
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return 'name has a character outside letters, digits, dot, underscore and dash';
  return null;
}

// Reads screenshots/ and holds every file to RULES.txt line 20. Throws on the first violation; the
// message carries the number the kit would refuse on.
function validateShots(dir) {
  if (!existsSync(dir)) throw fail('no screenshots directory at ' + dir);
  const files = readdirSync(dir)
    .filter((name) => !name.startsWith('.'))
    .filter((name) => {
      try {
        return statSync(join(dir, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
  if (files.length < LIMIT.minFiles) throw fail('screenshots/ holds ' + files.length + ' image(s); the kit needs at least ' + LIMIT.minFiles);
  if (files.length > LIMIT.maxFiles) throw fail('screenshots/ holds ' + files.length + ' files; the kit takes at most ' + LIMIT.maxFiles);

  const report = [];
  let phone = 0;
  for (const name of files) {
    const path = join(dir, name);
    const problem = shotNameProblem(name);
    if (problem) throw fail(name + ': ' + problem);
    const buffer = readFileSync(path);
    if (buffer.length > LIMIT.maxBytes) {
      throw fail(name + ' is ' + buffer.length + ' bytes; the kit caps a screenshot at ' + LIMIT.maxBytes);
    }
    const info = imageInfo(buffer);
    if (info.format === 'unknown') throw fail(name + ' is not a PNG or JPEG');
    if (!info.whole) throw fail(name + ' is a truncated ' + info.format + ', not a whole image');
    const long = Math.max(info.width, info.height);
    const short = Math.min(info.width, info.height);
    if (long > LIMIT.maxLong) throw fail(name + ' is ' + info.width + 'x' + info.height + '; the long side must be at most ' + LIMIT.maxLong);
    if (short < LIMIT.minShort) throw fail(name + ' is ' + info.width + 'x' + info.height + '; the short side must be at least ' + LIMIT.minShort);
    if (short >= LIMIT.minShort && short <= 460) phone += 1;
    report.push({
      file: name,
      format: info.format,
      width: info.width,
      height: info.height,
      bytes: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    });
  }
  if (!phone) throw fail('no screenshot is at a phone size: one must have a short side from 360 to about a phone\'s width');
  return report;
}

// ---------------------------------------------------------------- one capture pass

async function capturePass({ cdp, origin, outDir, shots }) {
  const written = [];

  // Everything the site needs is in the browser's own storage; a fresh profile starts empty, so the
  // app's own sample control is the only thing that seeds it.
  await cdp.send('Page.navigate', { url: origin + '/index.html' });
  await waitFor(cdp, 'document.readyState === "complete"', 'the app to load');
  const firstView = await firstSelector(cdp, ['[data-testid=view-overview]', '[data-testid=nav-overview]', 'main', 'body > *']);
  if (!firstView) throw fail('app/index.html rendered nothing (no <main>, no nav, no view root)');
  await settle(cdp);
  const seedNote = await seedSampleData(cdp);
  console.log('  sample data: ' + seedNote);

  for (const shot of shots) {
    await setViewport(cdp, shot.navWidth ?? shot.width, shot.navHeight ?? shot.height);
    const via = await gotoScreen(cdp, shot.view);
    await assertShotContent(cdp, shot);
    await setViewport(cdp, shot.width, shot.height);
    await settle(cdp);
    await assertPageHasContent(cdp, shot);
    await assertFitsWidth(cdp, shot);
    await evaluate(cdp, 'window.scrollTo(0, 0); document.documentElement.scrollTop = 0; true');
    await settle(cdp);

    const { buffer, format, quality } = await fitToLimit(cdp, shot);
    if (buffer.length < 12288) {
      throw fail('shot ' + shot.file + ' compresses to ' + buffer.length + ' bytes: the frame is almost blank');
    }
    const name = shot.file.replace(/\.png$/, format === 'jpeg' ? '.jpg' : '.png');
    writeFileSync(join(outDir, name), buffer);
    const info = imageInfo(buffer);
    console.log(
      '  ' + name + '  ' + info.width + 'x' + info.height + '  ' + buffer.length + ' B  ' +
        (format === 'jpeg' ? 'jpeg q' + quality : 'png') + '  <- ' + shot.view + ' (' + via + ')',
    );
    written.push({
      file: name,
      width: info.width,
      height: info.height,
      bytes: buffer.length,
      format,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    });
  }

  // A run owns the whole set: anything left from an earlier run would break the 3-to-4 rule.
  const keep = new Set(written.map((shot) => shot.file));
  for (const name of readdirSync(outDir)) {
    if (keep.has(name) || name.startsWith('.')) continue;
    if (!/\.(png|jpe?g)$/i.test(name)) continue;
    rmSync(join(outDir, name));
    console.log('  removed stale ' + name);
  }

  return written;
}

// What a shot actually shows: the same route, viewport and scroll as the capture, then the words
// in the frame with their distance from the top. A shot whose promise is not in this outline is a
// shot of the wrong screen, whatever its byte count says.
async function auditPass(cdp, origin, shots) {
  await cdp.send('Page.navigate', { url: origin + '/index.html' });
  await waitFor(cdp, 'document.readyState === "complete"', 'the app to load');
  await settle(cdp);
  console.log('  sample data: ' + (await seedSampleData(cdp)));
  for (const shot of shots) {
    await setViewport(cdp, shot.navWidth ?? shot.width, shot.navHeight ?? shot.height);
    await gotoScreen(cdp, shot.view);
    await setViewport(cdp, shot.width, shot.height);
    await settle(cdp);
    await evaluate(cdp, 'window.scrollTo(0, 0); document.documentElement.scrollTop = 0; true');
    await settle(cdp);
    const outline = await evaluate(
      cdp,
      '(function(){' +
        'var seen = [];' +
        'var nodes = document.querySelectorAll("h1, h2, h3, [data-testid]");' +
        'for (var i = 0; i < nodes.length; i++) {' +
        '  var el = nodes[i];' +
        '  var r = el.getBoundingClientRect();' +
        '  if (r.width < 2 || r.bottom <= 0 || r.top >= innerHeight) continue;' +
        '  var text = (el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 54);' +
        '  var testid = el.getAttribute("data-testid");' +
        '  seen.push("y=" + String(Math.round(r.top)).padStart(4) + "  " + (testid ? "[" + testid + "] " : el.tagName.toLowerCase() + "  ") + text);' +
        '}' +
        'return seen.slice(0, 40);' +
        '})()',
    );
    console.log('  ' + shot.file + '  ' + shot.width + 'x' + shot.height + '  (' + shot.view + ')');
    for (const line of outline.length ? outline : ['(nothing in the frame)']) console.log('     ' + line);
  }
  console.log('audit only: nothing was captured');
}

// ---------------------------------------------------------------- main

function parseArgs(argv) {
  const options = {
    app: join(REPO, 'app'),
    out: join(REPO, 'screenshots'),
    baseUrl: null,
    twice: false,
    checkOnly: false,
    probe: false,
    audit: false,
    evalJs: null,
    view: 'overview',
    keepProfile: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--app') options.app = resolve(argv[++index] ?? '');
    else if (arg === '--out') options.out = resolve(argv[++index] ?? '');
    else if (arg === '--base-url') options.baseUrl = argv[++index];
    else if (arg === '--twice') options.twice = true;
    else if (arg === '--check') options.checkOnly = true;
    else if (arg === '--probe') options.probe = true;
    else if (arg === '--audit') options.audit = true;
    else if (arg === '--eval') options.evalJs = argv[++index];
    else if (arg === '--view') options.view = argv[++index];
    else if (arg === '--keep-profile') options.keepProfile = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('node scripts/screenshots.mjs [--app DIR] [--out DIR] [--base-url URL] [--twice] [--check] [--probe]');
      process.exit(0);
    } else {
      throw fail('unknown argument ' + JSON.stringify(arg));
    }
  }
  return options;
}

function printReport(report) {
  console.log('');
  console.log('screenshots/ — ' + report.length + ' image(s), all within the kit limits');
  console.log('  ' + 'file'.padEnd(30) + 'kind'.padEnd(6) + 'size'.padEnd(12) + 'bytes'.padEnd(9) + 'sha256');
  for (const row of report) {
    console.log(
      '  ' + row.file.padEnd(30) + row.format.padEnd(6) + (row.width + 'x' + row.height).padEnd(12) +
        String(row.bytes).padEnd(9) + row.sha256.slice(0, 16),
    );
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const shots = SHOTS;

  if (options.checkOnly) {
    printReport(validateShots(options.out));
    console.log('check only: nothing was captured');
    return 0;
  }

  if (!options.baseUrl && !existsSync(join(options.app, 'index.html'))) {
    throw fail('no app/index.html under ' + options.app + ' (the site is not there yet)');
  }
  mkdirSync(options.out, { recursive: true });

  const passes = options.twice ? 2 : 1;
  const runs = [];

  for (let pass = 0; pass < passes; pass += 1) {
    if (passes > 1) console.log('pass ' + (pass + 1) + ' of ' + passes);
    const written = await oneRun({ options, shots });
    runs.push(written);
  }

  if (options.probe || options.evalJs) {
    console.log('nothing was captured');
    return 0;
  }

  if (passes > 1) {
    // Hashed at write time, not read back from the last pass: reading the directory afterwards would
    // compare the second run's files with themselves and call any difference a pass.
    const digests = runs.map((written) =>
      written.map((shot) => shot.file + ':' + shot.sha256).sort().join('\n'),
    );
    if (digests[0] !== digests[1]) {
      throw fail('two runs wrote different bytes: the capture is not deterministic');
    }
    console.log('determinism: both runs wrote identical bytes (' + runs[0].length + ' files)');
  }

  printReport(validateShots(options.out));
  return 0;
}

async function oneRun({ options, shots }) {
  const usingKitServer = existsSync(join(REPO, 'serve.ts')) && resolve(options.app) === join(REPO, 'app');
  let server = null;
  let serverChild = null;
  let chrome = null;
  let cdp = null;
  const profileDir = mkdtempSync(join(tmpdir(), 'shots-profile-'));

  try {
    let origin;
    if (options.baseUrl) {
      origin = options.baseUrl.replace(/\/+$/, '');
    } else if (usingKitServer) {
      const port = await freePort();
      serverChild = spawn(process.execPath, [join(REPO, 'serve.ts'), '--port', String(port)], {
        cwd: REPO,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      origin = 'http://127.0.0.1:' + port;
      await waitForHttp(origin + '/index.html', 15000);
    } else {
      const started = await startStaticServer(resolve(options.app), 0);
      server = started.server;
      origin = 'http://127.0.0.1:' + started.port;
    }

    const chromePath = resolveChrome();
    chrome = launchChrome(chromePath, profileDir, 1280, 900);
    const endpoint = await chromeEndpoints(profileDir);
    cdp = await CDP.connect(endpoint.wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: freezeScript(SHOT_CLOCK) });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    if (options.evalJs) {
      await cdp.send('Page.navigate', { url: origin + '/index.html' });
      await waitFor(cdp, 'document.readyState === "complete"', 'the app to load');
      await settle(cdp);
      const seed = await seedSampleData(cdp);
      console.log('  sample data: ' + seed);
      await gotoScreen(cdp, options.view);
      await settle(cdp);
      const answer = await evaluate(cdp, options.evalJs);
      console.log(typeof answer === 'string' ? answer : JSON.stringify(answer, null, 2));
      return [];
    }
    if (options.probe) {
      await probePass(cdp, origin);
      return [];
    }
    if (options.audit) {
      await auditPass(cdp, origin, shots);
      return [];
    }
    return await capturePass({ cdp, origin, outDir: options.out, shots });
  } finally {
    cdp?.close();
    if (chrome) {
      chrome.kill('SIGKILL');
      await sleep(150);
    }
    if (server) await new Promise((done) => server.close(done));
    if (serverChild) serverChild.kill('SIGKILL');
    if (options.keepProfile) console.log('  profile kept at ' + profileDir);
    else {
      // Chrome is still letting go of its profile directory; cleanup must never fail a run.
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          rmSync(profileDir, { recursive: true, force: true, maxRetries: 2 });
          break;
        } catch {
          await sleep(150);
        }
      }
    }
  }
}

// The limit checks are the part worth testing without a browser, so they are importable: a test
// opens this file, calls validateShots on a directory of made-up images, and expects the throw.
export { LIMIT, imageInfo, validateShots, shotNameProblem };

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().then(
    (code) => process.exit(typeof code === 'number' ? code : 0),
    (error) => {
      console.error('');
      console.error('screenshots failed: ' + error.message);
      process.exit(1);
    },
  );
}

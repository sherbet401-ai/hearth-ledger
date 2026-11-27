#!/usr/bin/env node
/**
 * scripts/dom-smoke.mjs
 *
 * Renders the savings goals, bills and sample-data modules in real headless
 * Chromium and drives the UI the way a person would: type a goal, fund it, add a
 * bill, mark it paid, clear everything, then load the sample. Prints one
 * PASS/FAIL line per step.
 *
 *   node scripts/dom-smoke.mjs                       # behaviour pass
 *   node scripts/dom-smoke.mjs --shot out.png --width 390   # seeded screenshot
 *
 * The fixture page goes to the OS temp dir; nothing outside app/ ships.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(here, '..', 'app');

const argsIn = process.argv.slice(2);
function flag(name, fallback) {
  const i = argsIn.indexOf(name);
  return i > -1 ? argsIn[i + 1] : fallback;
}
const chrome = flag('--chrome', '/usr/bin/chromium');
const shot = flag('--shot', null);
const width = flag('--width', '390');

const scripts = ['sample-data.js', 'goals.js', 'bills.js']
  .map((f) => '<script src="file://' + appDir + '/js/' + f + '"></scr' + 'ipt>')
  .join('\n');

const driver = [
  'window.addEventListener("load", function () {',
  '  var results = [];',
  '  function log(step, ok, detail) { results.push({ step: step, ok: !!ok, detail: detail || "" }); }',
  '  function $(sel, root) { return (root || document).querySelector(sel); }',
  '  function click(el) { if (!el) throw new Error("missing element"); el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }',
  '  function set(el, value) { if (!el) throw new Error("missing input"); el.value = value; }',
  '  try {',
  '    localStorage.clear();',
  '    var core = AHB.core;',
  '    log("modules", typeof AHB.Goals.add === "function" && typeof AHB.Bills.add === "function", "APIs present");',
  '    log("mounted", !!$("#goals-panel [data-testid=goal-form]") && !!$("#bills-panel [data-testid=bill-form]"), "both panels mounted on load");',
  '    log("empty-start", !!$("#sample-banner [data-testid=btn-load-sample]"), "load button offered on an empty device");',
  '',
  '    set($("#goals-panel input[name=goal-name]"), "New bike");',
  '    set($("#goals-panel input[name=goal-target]"), "900");',
  '    click($("#goals-panel [data-testid=btn-add-goal]"));',
  '    var goalRows = document.querySelectorAll("[data-testid=goal-row]");',
  '    log("goal-added", goalRows.length === 1 && /New bike/.test(goalRows[0].textContent), "row count " + goalRows.length);',
  '',
  '    set($("[data-testid=goal-row] input[name=contribute-amount]"), "300");',
  '    click($("[data-testid=goal-row] [data-testid=btn-contribute]"));',
  '    var bar = $("[data-testid=goal-row] [role=progressbar]");',
  '    log("goal-funded", !!bar && bar.getAttribute("aria-valuenow") === "30000" && bar.getAttribute("aria-valuemax") === "90000" && /33\.3%/.test($("[data-testid=goal-row]").textContent), "aria-valuenow " + (bar && bar.getAttribute("aria-valuenow")) + " of " + (bar && bar.getAttribute("aria-valuemax")));',
  '',
  '    set($("#bills-panel input[name=bill-name]"), "Water");',
  '    set($("#bills-panel input[name=bill-amount]"), "42.50");',
  '    set($("#bills-panel input[name=bill-day]"), "15");',
  '    click($("#bills-panel [data-testid=btn-add-bill]"));',
  '    var billRows = document.querySelectorAll("[data-testid=bill-row]");',
  '    log("bill-added", billRows.length === 1 && /Water/.test(billRows[0].textContent), "row count " + billRows.length);',
  '',
  '    var before = core.readState().transactions.length;',
  '    click($("[data-testid=bill-row] [data-testid=btn-post-bill]"));',
  '    var after = core.readState();',
  '    var txn = after.transactions[after.transactions.length - 1];',
  '    log("bill-paid", after.transactions.length === before + 1 && !!txn && txn.billId === after.bills[0].id && txn.amount === 42.5, "transactions " + before + " -> " + after.transactions.length + ", note " + (txn && txn.note));',
  '',
  '    click($("[data-testid=btn-clear-data]"));',
  '    var cleared = core.readState();',
  '    log("cleared", cleared.transactions.length === 0 && cleared.goals.length === 0 && cleared.bills.length === 0 && Object.keys(cleared.budgets).length === 0 && AHB.SampleData.isEmpty(), "transactions " + cleared.transactions.length + " goals " + cleared.goals.length + " bills " + cleared.bills.length);',
  '    log("clear-ui", document.querySelectorAll("[data-testid=goal-row]").length === 0 && document.querySelectorAll("[data-testid=bill-row]").length === 0, "rows gone from the page");',
  '',
  '    click($("[data-testid=btn-load-sample]"));',
  '    var sample = core.readState();',
  '    log("sample-loaded", AHB.SampleData.isSample() && sample.goals.length === 3 && sample.bills.length === 8 && sample.transactions.length > 50, "goals " + sample.goals.length + " bills " + sample.bills.length + " txns " + sample.transactions.length);',
  '    log("sample-ui", document.querySelectorAll("[data-testid=goal-row]").length === 3 && document.querySelectorAll("[data-testid=bill-row]").length === 8, "sample rows rendered");',
  '    log("sample-labelled", /Sample data/i.test($("#sample-banner").textContent) && /Example figures/.test($("#sample-banner").textContent), "banner says sample");',
  '',
  '    click($("[data-testid=btn-reload-sample]"));',
  '    log("sample-reloaded", AHB.SampleData.isSample() && AHB.Goals.list().length === 3, "still 3 goals");',
  '',
  '    /* layout: nothing may spill sideways, and buttons must be thumb-sized */',
  '    var vw = document.documentElement.clientWidth;',
  '    var widest = 0;',
  '    var spill = [];',
  '    document.querySelectorAll("#goals-panel *, #bills-panel *, #sample-banner *").forEach(function (n) {',
  '      var r = n.getBoundingClientRect();',
  '      if (!r.width) return;',
  '      widest = Math.max(widest, Math.round(r.right));',
  '      if (r.right > vw + 1 && spill.length < 4) spill.push(n.tagName.toLowerCase() + "." + (n.className || "-") + " right=" + Math.round(r.right) + " w=" + Math.round(r.width));',
  '    });',
  '    var all = [];',
  '    document.querySelectorAll("body *").forEach(function (n) {',
  '      var r = n.getBoundingClientRect();',
  '      if (r.width) all.push({ n: n, r: r.right });',
  '    });',
  '    all.sort(function (a, b) { return b.r - a.r; });',
  '    var top = all.slice(0, 3).map(function (x) { return x.n.tagName.toLowerCase() + "." + (x.n.className || "-") + "@" + Math.round(x.r); }).join(", ");',
  '    log("fits-width", document.documentElement.scrollWidth <= vw + 1 && widest <= vw + 1, "viewport " + vw + ", docScroll " + document.documentElement.scrollWidth + ", bodyScroll " + document.body.scrollWidth + ", rightmost " + widest + " | top: " + top + (spill.length ? " | " + spill.join(" ; ") : ""));',
  '    var small = [];',
  '    document.querySelectorAll("#goals-panel button, #bills-panel button, #sample-banner button").forEach(function (b) {',
  '      var r = b.getBoundingClientRect();',
  '      if (r.height && r.height < 32) small.push(b.textContent.slice(0, 20) + " (" + Math.round(r.height) + "px)");',
  '    });',
  '    log("tap-targets", small.length === 0, small.length ? small.join(", ") : "every button is at least 32px tall");',
  '    var tiny = [];',
  '    document.querySelectorAll("#goals-panel input, #bills-panel input, #bills-panel select").forEach(function (i) {',
  '      var fs = parseFloat(getComputedStyle(i).fontSize);',
  '      if (fs && fs < 14) tiny.push((i.name || i.tagName) + " " + fs + "px");',
  '    });',
  '    log("readable-inputs", tiny.length === 0, tiny.length ? tiny.join(", ") : "input text stays at 14px or larger");',
  '',
  '    /* accessibility spot checks the modules can control */',
  '    var unlabelled = [];',
  '    document.querySelectorAll("#goals-panel input, #goals-panel select, #bills-panel input, #bills-panel select").forEach(function (f) {',
  '      var ok = f.closest("label") || f.getAttribute("aria-label") || f.getAttribute("aria-labelledby") || f.type === "hidden";',
  '      if (!ok) unlabelled.push(f.name || f.tagName);',
  '    });',
  '    log("labels", unlabelled.length === 0, unlabelled.length ? unlabelled.join(", ") : "every field is labelled");',
  '    var nameless = [];',
  '    document.querySelectorAll("#goals-panel button, #bills-panel button, #sample-banner button").forEach(function (btn) {',
  '      if (!btn.textContent.trim() && !btn.getAttribute("aria-label")) nameless.push(btn.outerHTML.slice(0, 40));',
  '    });',
  '    log("button-names", nameless.length === 0, nameless.length ? nameless.join(" | ") : "every button has a name");',
  '    var bars = document.querySelectorAll("[role=progressbar]");',
  '    var badBars = 0;',
  '    bars.forEach(function (bar) {',
  '      if (bar.getAttribute("aria-valuemin") === null || bar.getAttribute("aria-valuemax") === null || bar.getAttribute("aria-valuenow") === null) badBars++;',
  '    });',
  '    log("progressbar-aria", bars.length > 0 && badBars === 0, bars.length + " bars, " + badBars + " missing aria values");',
  '',
  '    function lum(c) {',
  '      var nums = String(c || "").match(/[\d.]+/g);',
  '      if (!nums || nums.length < 3) return null;',
  '      var p = nums.map(Number);',
  '      var a = p.slice(0, 3).map(function (v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });',
  '      return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];',
  '    }',
  '    function contrast(fg, bg) {',
  '      var a = lum(fg), b = lum(bg);',
  '      if (a === null || b === null) return 21;',
  '      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);',
  '    }',
  '    function effectiveBg(n) {',
  '      while (n && n !== document.documentElement) {',
  '        var bg = getComputedStyle(n).backgroundColor;',
  '        if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;',
  '        n = n.parentElement;',
  '      }',
  '      return "rgb(255,255,255)";',
  '    }',
  '    var lowContrast = [];',
  '    document.querySelectorAll(".ahb-sample__text, .ahb-goals__lede, .ahb-bills__lede, .ahb-goal__stats, .ahb-bill__meta, .ahb-bills__summary, .ahb-sample__status").forEach(function (n) {',
  '      var r = n.getBoundingClientRect();',
  '      if (!r.width) return;',
  '      var ratio = contrast(getComputedStyle(n).color, effectiveBg(n));',
  '      if (ratio < 4.5) lowContrast.push((n.className || n.tagName) + " " + ratio.toFixed(2) + ":1");',
  '    });',
  '    log("contrast", lowContrast.length === 0, lowContrast.length ? lowContrast.join(", ") : "body text meets 4.5:1");',
  '  } catch (err) {',
  '    results.push({ step: "threw", ok: false, detail: String((err && err.stack) || err) });',
  '  }',
  '  document.getElementById("out").textContent = JSON.stringify(results);',
  '});'
].join('\n');

const seedDriver = [
  'window.addEventListener("load", function () {',
  '  localStorage.clear();',
  '  AHB.SampleData.load({});',
  '  AHB.Goals.render(); AHB.Bills.render();',
  '  document.title = "seeded";',
  '});'
].join('\n');

const errHook = '<scr' + 'ipt>window.__err = null;window.addEventListener("error",function(e){window.__err=(e.message||"error")+" @"+(e.filename||"")+":"+e.lineno;});</scr' + 'ipt>';

const html = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>dom smoke</title>' +
  ['base', 'layout', 'components'].map(function (name) { return '<link rel="stylesheet" href="file://' + appDir + '/css/' + name + '.css">'; }).join('') +
  '<style>body{margin:0;padding:16px;background:#f6f1e4}#goals-panel,#bills-panel,#sample-banner{margin:0 0 24px}#out{white-space:pre-wrap}</style>' +
  '</head>\n<body>\n' + errHook + '\n' +
  '<div id="sample-banner"></div>\n<div id="goals-panel"></div>\n<div id="bills-panel"></div>\n<pre id="out" hidden></pre>\n' +
  scripts + '\n<script>\n' + (shot ? seedDriver : driver) + '\n</scr' + 'ipt>\n</body></html>\n';

const file = path.join(os.tmpdir(), 'ahb-dom-smoke-' + process.pid + '.html');
fs.writeFileSync(file, html);

const chromeArgs = ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--virtual-time-budget=4000'];
chromeArgs.push('--window-size=' + width + ',1700');
if (shot) chromeArgs.push('--hide-scrollbars', '--screenshot=' + shot);
else chromeArgs.push('--dump-dom');
chromeArgs.push('file://' + file);

const run = spawnSync(chrome, chromeArgs, { encoding: 'utf8', timeout: 60000 });
fs.rmSync(file, { force: true });

if (run.error) { console.error('chrome failed: ' + run.error.message); process.exit(2); }

if (shot) {
  if (!fs.existsSync(shot)) { console.error('no screenshot written\n' + (run.stderr || '').slice(0, 800)); process.exit(2); }
  console.log('screenshot: ' + shot + ' (' + fs.statSync(shot).size + ' bytes)');
  process.exit(0);
}

const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(run.stdout || '');
if (!m) { console.error('no output element in dump\n' + (run.stderr || '').slice(0, 1500)); process.exit(2); }
const text = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const results = JSON.parse(text);
let failed = 0;
for (const r of results) {
  console.log((r.ok ? 'PASS  ' : 'FAIL  ') + r.step + (r.detail ? ' - ' + r.detail : ''));
  if (!r.ok) failed++;
}
console.log('');
console.log('dom smoke: ' + (results.length - failed) + ' / ' + results.length + ' passed');
process.exit(failed ? 1 : 0);

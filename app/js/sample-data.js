/*!
 * app/js/sample-data.js
 *
 * Owns:
 *   - AHB.core         shared helpers: storage bridge, dates, money, escaping, tiny DOM kit
 *   - AHB.SampleData   the labelled sample household dataset, plus clear / reload controls and banner UI
 *
 * Load order: this file first, then goals.js and bills.js (they read AHB.core lazily).
 * Plain classic script: no imports, no build step, no network. Works from file:// and on a phone.
 *
 * Storage contract (one state object):
 *   { transactions: [], categories: [], budgets: {}, goals: [], bills: [], meta: {} }
 * If another module has registered AHB.store with getState()/setState()/addTransaction(),
 * this core defers to it and keeps its own copy of goals/bills/meta under a second key so
 * nothing is lost when that store does not round-trip those sections.
 */
(function (global) {
  'use strict';

  var A = global.AHB || (global.AHB = {});

  /* ------------------------------------------------------------------ core */

  function buildCore() {
    var KEY = 'ahb:v1';
    var SECTIONS = 'ahb:sections:v1';
    var memory = {};

    function ls() {
      try { return global.localStorage || null; } catch (e) { return null; }
    }
    function lsGet(k) {
      var s = ls();
      if (s) { try { var v = s.getItem(k); if (v != null) return v; } catch (e) {} }
      return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null;
    }
    function lsSet(k, v) {
      memory[k] = v;
      var s = ls();
      if (s) { try { s.setItem(k, v); } catch (e) {} }
    }
    function lsDel(k) {
      delete memory[k];
      var s = ls();
      if (s) { try { s.removeItem(k); } catch (e) {} }
    }

    function uid(prefix) {
      var n = uid.n = (uid.n || 0) + 1;
      var rnd = Math.random().toString(36).slice(2, 8);
      return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + n.toString(36) + rnd;
    }

    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function toISO(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
    function parseISO(iso) {
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
      if (!m) return null;
      return new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0, 0);
    }
    function isISO(iso) {
      var d = parseISO(iso);
      if (!d) return false;
      return String(iso).slice(5) === pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    function todayISO() { return toISO(new Date()); }
    function addDays(iso, n) {
      var d = parseISO(iso); if (!d) return iso;
      d.setDate(d.getDate() + n);
      return toISO(d);
    }
    function addMonths(iso, n) {
      var d = parseISO(iso); if (!d) return iso;
      var day = d.getDate();
      var y = d.getFullYear();
      var m = d.getMonth() + n;
      var last = new Date(y, m + 1, 0).getDate();
      return toISO(new Date(y, m, Math.min(day, last), 12, 0, 0, 0));
    }
    function daysInMonth(iso) {
      var d = parseISO(iso); if (!d) return 30;
      return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    }
    function daysBetween(fromISO, toISOValue) {
      var a = parseISO(fromISO), b = parseISO(toISOValue);
      if (!a || !b) return 0;
      return Math.round((b.getTime() - a.getTime()) / 86400000);
    }
    function monthKey(iso) { return String(iso || '').slice(0, 7); }
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    function formatMonth(key) {
      var m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
      if (!m) return String(key || '');
      return MONTHS[+m[2] - 1] + ' ' + m[1];
    }
    function monthStart(key) { return String(key || todayISO().slice(0, 7)) + '-01'; }
    function lastDayOfMonth(key) { var s = monthStart(key); return s.slice(0, 8) + pad(daysInMonth(s)); }

    function money(n) {
      var v = Number(n);
      if (!isFinite(v)) v = 0;
      return Math.round(v * 100) / 100;
    }
    var fmtCache = null;
    function formatter() {
      if (fmtCache) return fmtCache;
      try {
        fmtCache = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
      } catch (e) {
        fmtCache = { format: function (v) { return '$' + (Math.round(v * 100) / 100).toFixed(2); } };
      }
      return fmtCache;
    }
    function fmt(n) { return formatter().format(money(n)); }
    function fmtCompact(n) {
      var v = money(n);
      if (Math.abs(v) >= 1000) return '$' + (Math.round(v / 100) / 10) + 'k';
      return '$' + Math.round(v);
    }
    function pct(part, whole) {
      if (!whole) return 0;
      return Math.max(0, Math.min(999, Math.round((part / whole) * 1000) / 10));
    }

    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function defaultCategories() {
      return [
        { id: 'housing', name: 'Housing', type: 'expense', color: '#4f6d5a' },
        { id: 'groceries', name: 'Groceries', type: 'expense', color: '#6a8f3c' },
        { id: 'utilities', name: 'Utilities', type: 'expense', color: '#3f7f8c' },
        { id: 'transport', name: 'Transport', type: 'expense', color: '#8a6b3a' },
        { id: 'childcare', name: 'Childcare', type: 'expense', color: '#8c5a7a' },
        { id: 'dining', name: 'Dining out', type: 'expense', color: '#b0743a' },
        { id: 'health', name: 'Health', type: 'expense', color: '#a2543f' },
        { id: 'subscriptions', name: 'Subscriptions', type: 'expense', color: '#6b6f8c' },
        { id: 'household', name: 'Household', type: 'expense', color: '#7d7f4a' },
        { id: 'gifts', name: 'Gifts & giving', type: 'expense', color: '#9a6a4a' },
        { id: 'salary', name: 'Salary', type: 'income', color: '#2f6f4f' },
        { id: 'freelance', name: 'Freelance', type: 'income', color: '#3c7f6a' },
        { id: 'other-income', name: 'Other income', type: 'income', color: '#4a7f9a' }
      ];
    }

    function emptyState() {
      return {
        transactions: [],
        categories: defaultCategories(),
        budgets: {},
        goals: [],
        bills: [],
        meta: { sample: false }
      };
    }

    function readSections() {
      var raw = lsGet(SECTIONS);
      if (!raw) return {};
      try {
        var p = JSON.parse(raw);
        return p && typeof p === 'object' ? p : {};
      } catch (e) { return {}; }
    }

    function readState() {
      var base = null;
      var S = A.store;
      if (S && typeof S.getState === 'function') {
        try { base = S.getState(); } catch (e) { base = null; }
      }
      if (!base || typeof base !== 'object') {
        var raw = lsGet(KEY);
        if (raw) { try { base = JSON.parse(raw); } catch (e) { base = null; } }
      }
      if (!base || typeof base !== 'object' || Array.isArray(base)) base = emptyState();

      if (!Array.isArray(base.transactions)) base.transactions = [];
      if (!Array.isArray(base.categories) || !base.categories.length) base.categories = defaultCategories();
      if (!base.budgets || typeof base.budgets !== 'object' || Array.isArray(base.budgets)) base.budgets = {};

      var extra = readSections();
      if (!Array.isArray(base.goals) && Array.isArray(extra.goals)) base.goals = extra.goals;
      if (!Array.isArray(base.bills) && Array.isArray(extra.bills)) base.bills = extra.bills;
      if (!Array.isArray(base.goals)) base.goals = [];
      if (!Array.isArray(base.bills)) base.bills = [];
      if (!base.meta || typeof base.meta !== 'object') base.meta = {};
      if (!base.meta.sample && extra.meta && extra.meta.sample) base.meta.sample = true;
      return base;
    }

    function writeAll(state) {
      var sections = { goals: state.goals || [], bills: state.bills || [], meta: state.meta || {} };
      lsSet(SECTIONS, JSON.stringify(sections));
      var S = A.store;
      var handled = false;
      if (S && typeof S.setState === 'function') {
        try { S.setState(state); handled = true; } catch (e) { handled = false; }
      }
      if (!handled) lsSet(KEY, JSON.stringify(state));
      notify('data');
      return state;
    }

    function patch(mutator) {
      var state = readState();
      var out = mutator(state);
      writeAll(state);
      return out === undefined ? state : out;
    }

    /* -> {transaction} on success, {error} when the ledger refuses the entry */
    function postTransaction(txn) {
      var full = {
        id: txn.id || uid('txn'),
        date: txn.date || todayISO(),
        type: txn.type === 'income' ? 'income' : 'expense',
        amount: Math.abs(money(txn.amount)),
        categoryId: txn.categoryId || '',
        note: String(txn.note || ''),
        source: txn.source || 'manual',
        billId: txn.billId || null,
        createdAt: new Date().toISOString()
      };
      var S = A.store;
      if (S && typeof S.addTransaction === 'function') {
        var made = null;
        try { made = S.addTransaction(full); } catch (e) { made = { ok: false, error: e && e.message }; }
        if (made && made.ok === false) {
          return { error: made.error || 'The ledger would not take that entry.' };
        }
        notify('transactions');
        return { transaction: (made && made.transaction) || full };
      }
      var state = readState();
      state.transactions.push(full);
      writeAll(state);
      notify('transactions');
      return { transaction: full };
    }

    function clearAll() {
      lsDel(KEY);
      lsDel(SECTIONS);
      var S = A.store;
      if (S) {
        if (typeof S.replaceState === 'function') { try { S.replaceState(emptyState()); } catch (e) {} }
        else if (typeof S.setState === 'function') { try { S.setState(emptyState()); } catch (e) {} }
        if (typeof S.clear === 'function') { try { S.clear(); } catch (e) {} }
      }
      notify('clear');
    }

    function subscribers() {
      if (!subscribers.list) subscribers.list = [];
      return subscribers.list;
    }
    function subscribe(fn) {
      subscribers().push(fn);
      return function () {
        var i = subscribers().indexOf(fn);
        if (i >= 0) subscribers().splice(i, 1);
      };
    }
    function notify(source) {
      var ev = { source: source || 'data' };
      if (typeof global.document !== 'undefined' && global.document && typeof global.CustomEvent === 'function') {
        try { global.document.dispatchEvent(new global.CustomEvent('ahb:changed', { detail: ev })); } catch (e) {}
      }
      var list = subscribers();
      for (var i = 0; i < list.length; i++) { try { list[i](ev); } catch (e) {} }
      var S = A.store;
      if (S && typeof S.notify === 'function') { try { S.notify(ev); } catch (e) {} }
    }
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('storage', function (e) {
        var k = e && e.key;
        if (k === KEY || k === SECTIONS) notify('storage');
      });
    }

    /* tiny DOM kit: no innerHTML with user text, ever */
    function h(tag, attrs, kids) {
      var el = global.document.createElement(tag);
      if (attrs) {
        for (var k in attrs) {
          if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
          var v = attrs[k];
          if (v == null || v === false) continue;
          if (k === 'text') el.textContent = String(v);
          else if (k === 'html') el.innerHTML = v;
          else if (k === 'class') el.className = v;
          else if (k === 'dataset') { for (var d in v) { if (Object.prototype.hasOwnProperty.call(v, d)) el.setAttribute('data-' + d, v[d]); } }
          else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
          else if (k === 'value') el.value = v;
          else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required') el[k] = !!v;
          else el.setAttribute(k, v);
        }
      }
      if (kids != null) {
        var list = Array.isArray(kids) ? kids : [kids];
        for (var i = 0; i < list.length; i++) {
          var c = list[i];
          if (c == null || c === false) continue;
          el.appendChild(typeof c === 'string' ? global.document.createTextNode(c) : c);
        }
      }
      return el;
    }
    function clearNode(el) { while (el && el.firstChild) el.removeChild(el.firstChild); }

    function injectStyle(id, css) {
      if (typeof global.document === 'undefined' || !global.document) return;
      if (global.document.getElementById(id)) return;
      var s = global.document.createElement('style');
      s.id = id;
      s.appendChild(global.document.createTextNode(css));
      (global.document.head || global.document.documentElement).appendChild(s);
    }

    return {
      KEY: KEY,
      SECTIONS: SECTIONS,
      uid: uid, today: todayISO, toISO: toISO, parseISO: parseISO, isISO: isISO,
      addDays: addDays, addMonths: addMonths, daysBetween: daysBetween, daysInMonth: daysInMonth,
      monthKey: monthKey, monthStart: monthStart, lastDayOfMonth: lastDayOfMonth, formatMonth: formatMonth,
      money: money, fmt: fmt, fmtCompact: fmtCompact, pct: pct, esc: esc,
      defaultCategories: defaultCategories, emptyState: emptyState,
      readState: readState, writeAll: writeAll, patch: patch, postTransaction: postTransaction,
      clearAll: clearAll, subscribe: subscribe, notify: notify,
      h: h, clearNode: clearNode, injectStyle: injectStyle
    };
  }

  var core = A.core || buildCore();
  A.core = core;

  /* -------------------------------------------------- deterministic sample */

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var BUDGETS = {
    housing: 1900, groceries: 720, utilities: 260, transport: 260, childcare: 700,
    dining: 160, health: 120, subscriptions: 40, household: 120, gifts: 50
  };

  /* one monthly run of the household, used for the closed months */
  function monthExpenses(rand, year, monthIndex) {
    function day(d) { return new Date(year, monthIndex, Math.min(d, new Date(year, monthIndex + 1, 0).getDate()), 12).toISOString().slice(0, 10); }
    function jitter(base, spread) { return core.money(base + (rand() * 2 - 1) * spread); }
    var rows = [
      ['groceries', 'Weekly grocery run', jitter(138, 22), day(3)],
      ['groceries', 'Weekly grocery run', jitter(142, 22), day(10)],
      ['groceries', 'Weekly grocery run', jitter(131, 20), day(17)],
      ['groceries', 'Weekly grocery run', jitter(147, 22), day(24)],
      ['groceries', 'Corner shop top-up', jitter(21, 9), day(13)],
      ['utilities', 'Electricity', jitter(101, 16), day(12)],
      ['utilities', 'Water', jitter(43, 8), day(20)],
      ['utilities', 'Internet', 65, day(18)],
      ['utilities', 'Two mobile phones', 82, day(22)],
      ['transport', 'Fuel', jitter(58, 10), day(7)],
      ['transport', 'Fuel', jitter(54, 10), day(21)],
      ['transport', 'Transit pass', 78, day(2)],
      ['childcare', 'Daycare', 640, day(3)],
      ['childcare', 'School supplies', jitter(26, 10), day(15)],
      ['dining', 'Friday pizza', jitter(41, 9), day(6)],
      ['dining', 'Friday pizza', jitter(38, 9), day(20)],
      ['dining', 'Coffee and pastries', 14.5, day(9)],
      ['dining', 'Coffee and pastries', 12.8, day(23)],
      ['health', 'Pharmacy', jitter(28, 12), day(11)],
      ['health', 'Gym membership', 39, day(8)],
      ['subscriptions', 'Streaming', 17.99, day(5)],
      ['subscriptions', 'Music subscription', 10.99, day(11)],
      ['household', 'Household supplies', jitter(56, 14), day(16)],
      ['household', 'Laundry and cleaning', jitter(34, 8), day(26)],
      ['gifts', 'Birthday gift', jitter(38, 12), day(19)],
      ['transport', 'Parking', jitter(9, 4), day(27)]
    ];
    return rows.map(function (r) {
      return { categoryId: r[0], note: r[1], amount: r[2], date: r[3] };
    });
  }

  function buildSample(today) {
    var todayISOValue = today || core.today();
    var anchor = core.parseISO(todayISOValue);
    var rand = mulberry32(20261127);
    var transactions = [];

    function push(type, categoryId, note, amount, date, extra) {
      var t = {
        id: 'sample_' + transactions.length,
        date: date,
        type: type,
        amount: core.money(amount),
        categoryId: categoryId,
        note: note,
        source: 'sample',
        createdAt: date + 'T09:15:00.000Z'
      };
      if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) t[k] = extra[k];
      transactions.push(t);
    }

    /* three closed months, then the current month up to today */
    for (var back = 3; back >= 0; back--) {
      var cursor = new Date(anchor.getFullYear(), anchor.getMonth() - back, 1, 12);
      var y = cursor.getFullYear();
      var m = cursor.getMonth();
      var isCurrent = back === 0;

      push('income', 'salary', 'Salary, net of tax', 5200, new Date(y, m, 1, 12).toISOString().slice(0, 10));
      if (back !== 2) {
        push('income', 'freelance', 'Freelance design work', core.money(420 + rand() * 380), new Date(y, m, 17, 12).toISOString().slice(0, 10));
      }
      if (back === 1) {
        push('income', 'other-income', 'Tax refund', 312.4, new Date(y, m, 9, 12).toISOString().slice(0, 10));
      }

      var rows = monthExpenses(rand, y, m);
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (isCurrent && core.parseISO(row.date) > anchor) continue;
        push('expense', row.categoryId, row.note, row.amount, row.date);
      }
    }

    /* the entries a bill also covers are marked so the bills screen reads honestly */
    for (var t = 0; t < transactions.length; t++) {
      if (transactions[t].note === 'Internet' || transactions[t].note === 'Daycare') {
        transactions[t].source = 'bill';
      }
    }

    function nextDue(anchorDay, monthOffset) {
      var base = new Date(anchor.getFullYear(), anchor.getMonth() + (monthOffset || 0), Math.min(anchorDay, 28), 12);
      var iso = base.toISOString().slice(0, 10);
      if (core.daysBetween(todayISOValue, iso) < 0) iso = core.addMonths(iso, 1);
      return iso;
    }

    var bills = [
      { name: 'Rent', amount: 1850, cadence: 'monthly', categoryId: 'housing', nextDue: nextDue(1) },
      { name: 'Daycare', amount: 640, cadence: 'monthly', categoryId: 'childcare', nextDue: nextDue(3) },
      { name: 'Streaming', amount: 17.99, cadence: 'monthly', categoryId: 'subscriptions', nextDue: nextDue(5) },
      { name: 'Car insurance', amount: 118, cadence: 'monthly', categoryId: 'transport', nextDue: nextDue(9) },
      { name: 'Electricity', amount: 96, cadence: 'monthly', categoryId: 'utilities', nextDue: nextDue(12) },
      { name: 'Internet', amount: 65, cadence: 'monthly', categoryId: 'utilities', nextDue: nextDue(18) },
      { name: 'Two mobile phones', amount: 82, cadence: 'monthly', categoryId: 'utilities', nextDue: nextDue(22) },
      { name: 'Renters insurance', amount: 168, cadence: 'yearly', categoryId: 'housing', nextDue: nextDue(14, 3) }
    ].map(function (b, i) {
      return {
        id: 'sample_bill_' + i,
        name: b.name,
        amount: core.money(b.amount),
        cadence: b.cadence,
        categoryId: b.categoryId,
        nextDue: b.nextDue,
        anchorDay: core.parseISO(b.nextDue).getDate(),
        createdAt: todayISOValue + 'T08:00:00.000Z'
      };
    });

    var goals = [
      {
        id: 'sample_goal_0', name: 'Emergency fund', target: 9000, saved: 4200,
        targetDate: core.addMonths(todayISOValue, 14), note: 'Six months of essential bills',
        contributions: [
          { id: 'sample_c0', date: core.addMonths(todayISOValue, -3), amount: 400 },
          { id: 'sample_c1', date: core.addMonths(todayISOValue, -2), amount: 400 },
          { id: 'sample_c2', date: core.addMonths(todayISOValue, -1), amount: 400 }
        ]
      },
      {
        id: 'sample_goal_1', name: 'Holiday trip', target: 2400, saved: 610,
        targetDate: core.addMonths(todayISOValue, 7), note: 'Two weeks away, flights and a rental',
        contributions: [
          { id: 'sample_c3', date: core.addMonths(todayISOValue, -2), amount: 150 },
          { id: 'sample_c4', date: core.addMonths(todayISOValue, -1), amount: 200 }
        ]
      },
      {
        id: 'sample_goal_2', name: 'Replace the laptop', target: 1500, saved: 250,
        targetDate: core.addMonths(todayISOValue, 5), note: 'The old one is on its last hinge',
        contributions: [
          { id: 'sample_c5', date: core.addMonths(todayISOValue, -1), amount: 250 }
        ]
      }
    ];

    return {
      transactions: transactions,
      categories: core.defaultCategories(),
      budgets: { [core.monthKey(todayISOValue)]: BUDGETS },
      goals: goals,
      bills: bills,
      meta: {
        sample: true,
        sampleLabel: 'Sample household data',
        household: 'Two adults, one child, one car',
        generatedFor: todayISOValue
      }
    };
  }

  /* ------------------------------------------------------------ data entry */

  function isSample() {
    var st = core.readState();
    return !!(st.meta && st.meta.sample);
  }

  function loadSample(opts) {
    var options = opts || {};
    var fresh = buildSample(options.today || core.today());
    if (options.merge) {
      var st = core.readState();
      /* merge keeps anything the user typed: sample rows use ids that never collide */
      st.transactions = st.transactions.concat(fresh.transactions);
      st.budgets[core.monthKey()] = fresh.budgets[core.monthKey()];
      st.goals = st.goals.concat(fresh.goals);
      st.bills = st.bills.concat(fresh.bills);
      st.meta = Object.assign({}, st.meta, fresh.meta);
      core.writeAll(st);
      return st;
    }
    core.writeAll(fresh);
    return fresh;
  }

  function clearAll() {
    var empty = core.emptyState();
    empty.meta = { sample: false, clearedAt: core.today() };
    core.clearAll();
    core.writeAll(empty);
    return empty;
  }

  var SampleData = {
    isSample: isSample,
    buildSample: buildSample,
    load: loadSample,
    clear: clearAll,
    reload: function () { return loadSample({}); },
    isEmpty: function () {
      var st = core.readState();
      return st.transactions.length === 0 && st.goals.length === 0 && st.bills.length === 0 &&
        Object.keys(st.budgets).length === 0;
    },
    budgets: BUDGETS,
    mount: mountBanner
  };

  /* ------------------------------------------------------------ banner UI */

  var CSS = [
    '.ahb-sample.card{display:grid;gap:var(--space-2);margin:0}',
    '.ahb-sample .banner-row{display:flex;flex-wrap:wrap;gap:var(--space-2) var(--space-3);align-items:center}',
    '.ahb-sample .banner-text{flex:1 1 20rem;margin:0;font-size:var(--step--1);line-height:1.45;color:var(--ink-2);min-width:0}',
    '.ahb-sample .banner-text b{color:var(--ink);font-weight:650}',
    '.ahb-sample .banner-actions{display:flex;gap:.4rem;flex-wrap:wrap}',
    '.ahb-sample .banner-status{margin:0;display:flex;gap:.6rem;align-items:center;flex-wrap:wrap}'
  ].join('');

  function mountBanner(root) {
    if (!root || typeof global.document === 'undefined') return null;
    core.injectStyle('ahb-sample-css', CSS);
    root.classList.add('ahb-sample', 'card');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Sample data');

    var snapshot = null;   /* the whole previous state, for Undo */
    var note = '';         /* one line under the buttons */
    var undoTimer = null;

    function setNote(msg, undoState) {
      note = msg || '';
      snapshot = undoState || null;
      if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
      if (undoState) undoTimer = setTimeout(function () { snapshot = null; note = ''; undoTimer = null; render(); }, 20000);
    }

    function render() {
      core.clearNode(root);
      var empty = SampleData.isEmpty();
      var sample = !empty && isSample();
      var st = core.readState();
      var stale = !!(sample && st.meta && st.meta.generatedFor && st.meta.generatedFor !== core.today());
      root.setAttribute('data-empty', empty ? 'true' : 'false');

      var row = core.h('div', { class: 'banner-row' });
      row.appendChild(core.h('span', {
        class: 'badge ' + (empty ? 'badge--quiet' : sample ? 'badge--sample' : 'badge--good'),
        text: empty ? 'Empty' : sample ? 'Sample data' : 'Your data'
      }));

      var text = core.h('p', { class: 'banner-text' });
      if (empty) {
        text.appendChild(core.h('b', { text: 'Nothing here yet. ' }));
        text.appendChild(global.document.createTextNode('Add your own income and spending, or load a worked example to look around first.'));
      } else if (sample) {
        text.appendChild(core.h('b', { text: 'Example figures, not your money. ' }));
        text.appendChild(global.document.createTextNode('Four months of a made-up household: two adults, one child, one car. Clear it to start from empty, or reload a fresh copy whenever you want.'));
        if (stale) {
          text.appendChild(global.document.createTextNode(' This copy was generated on ' + st.meta.generatedFor + '; reload it to move the dates to this month.'));
        }
      } else {
        text.appendChild(core.h('b', { text: 'Your own figures. ' }));
        text.appendChild(global.document.createTextNode('Kept in this browser only. Load the sample household any time to look around, or clear everything and start again.'));
      }
      row.appendChild(text);

      var actions = core.h('div', { class: 'banner-actions' });
      if (empty) {
        actions.appendChild(core.h('button', {
          type: 'button', class: 'btn btn-primary btn-sm', 'data-testid': 'btn-load-sample', text: 'Load sample data',
          onclick: function () { doLoad(); }
        }));
      } else {
        actions.appendChild(core.h('button', {
          type: 'button', class: 'btn btn-ghost btn-sm',
          'data-testid': sample ? 'btn-reload-sample' : 'btn-load-sample',
          text: sample ? 'Reload sample data' : 'Load sample data',
          onclick: function () { doLoad(); }
        }));
        actions.appendChild(core.h('button', {
          type: 'button', class: 'btn btn-danger btn-sm', 'data-testid': 'btn-clear-data', text: 'Clear all data',
          onclick: function () { doClear(); }
        }));
      }
      row.appendChild(actions);
      root.appendChild(row);

      var statusLine = core.h('p', { class: 'section-note banner-status', role: 'status', 'aria-live': 'polite' });
      statusLine.appendChild(core.h('span', {
        text: note || 'Clearing keeps your category list and removes every entry, goal, bill and budget. Nothing leaves this browser.'
      }));
      if (snapshot) {
        statusLine.appendChild(core.h('button', {
          type: 'button', class: 'btn btn-quiet btn-sm', 'data-testid': 'btn-undo-data', text: 'Undo',
          onclick: function () {
            var backState = snapshot;
            core.writeAll(backState);
            setNote('Put back what was here before.');
            render();
            core.notify('sample');
          }
        }));
      }
      root.appendChild(statusLine);
    }

    function doClear() {
      var had = SampleData.isEmpty() ? 0 : (function () {
        var s = core.readState();
        return s.transactions.length + s.goals.length + s.bills.length;
      })();
      var before = had ? JSON.parse(JSON.stringify(core.readState())) : null;
      SampleData.clear();
      setNote(had
        ? 'Deleted ' + had + ' record' + (had === 1 ? '' : 's') + '. This device is empty and ready for your own figures.'
        : 'This device was already empty.', before);
      render();
      core.notify('sample');
    }

    function doLoad() {
      var s = core.readState();
      var had = s.transactions.length + s.goals.length + s.bills.length;
      var before = had ? JSON.parse(JSON.stringify(s)) : null;
      SampleData.load({});
      var after = core.readState();
      setNote('Loaded the sample household: ' + after.transactions.length + ' example transactions, ' + after.goals.length +
        ' goals and ' + after.bills.length + ' bills. It is labelled as sample wherever it shows.', before);
      render();
      core.notify('sample');
    }

    render();
    var off = core.subscribe(function () { if (!root.contains(global.document.activeElement)) render(); });
    return { render: render, destroy: off, root: root };
  }

  A.SampleData = SampleData;

  /* auto-mount any slot the shell provides */
  function autoMount() {
    if (typeof global.document === 'undefined' || !global.document) return;
    var slots = global.document.querySelectorAll('[data-sample-banner], #sample-banner, .ahb-sample-slot');
    for (var i = 0; i < slots.length; i++) {
      if (!slots[i].getAttribute('data-mounted')) {
        slots[i].setAttribute('data-mounted', '1');
        mountBanner(slots[i]);
      }
    }
  }
  if (typeof global.document !== 'undefined' && global.document) {
    if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', autoMount);
    else autoMount();
    global.document.addEventListener('ahb:mount', autoMount);
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = SampleData; }
})(typeof globalThis !== 'undefined' ? globalThis : this);

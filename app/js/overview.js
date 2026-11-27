/* app/js/overview.js
 * Monthly overview: income, spending, balance and savings rate, with a month
 * stepper and month-over-month comparison. Read-only.
 *
 * Public API
 *   Overview.totals(state, month)   -> { income, spending, balance, savingsRate, savingsRateText, count }
 *   Overview.compare(state, month)  -> { prev, incomeDelta, spendingDelta, incomePct, spendingPct }
 *   Overview.render(root, state, opts)
 *   Overview.mount(root, opts)
 *
 * opts: { month: 'YYYY-MM', currency: 'USD' }
 * The selected month lives on BudgetsCore.month so budgets.js and charts.js
 * stay on the same month.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(typeof globalThis !== 'undefined' ? globalThis : {}); }
  else { root.Overview = factory(root); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function r2(n) { return Math.round(n * 100) / 100; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      if (c === '&') return '&amp;';
      if (c === '<') return '&lt;';
      if (c === '>') return '&gt;';
      if (c === '"') return '&quot;';
      return '&#39;';
    });
  }

  function currentMonth() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function monthLabel(key) {
    if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return String(key || '');
    var y = key.slice(0, 4), m = parseInt(key.slice(5, 7), 10);
    return MONTH_NAMES[(m - 1 + 12) % 12] + ' ' + y;
  }

  function shiftMonth(key, delta) {
    if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return currentMonth();
    var y = parseInt(key.slice(0, 4), 10), m = parseInt(key.slice(5, 7), 10) + delta;
    while (m < 1) { m += 12; y -= 1; }
    while (m > 12) { m -= 12; y += 1; }
    return y + '-' + pad2(m);
  }

  function core() {
    return (typeof globalThis !== 'undefined') ? (globalThis.BudgetsCore = globalThis.BudgetsCore || {}) : {};
  }

  function getMonth(opts) {
    if (opts && opts.month) return opts.month;
    var c = core();
    return c.month || currentMonth();
  }

  function currencyOf(state, opts) {
    return (opts && opts.currency) || (state && state.settings && state.settings.currency) || 'USD';
  }

  function money(v, cur) {
    var n = num(v);
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency', currency: cur || 'USD',
        minimumFractionDigits: 2, maximumFractionDigits: 2
      }).format(n);
    } catch (e) { return (cur || 'USD') + ' ' + n.toFixed(2); }
  }

  function amountOf(tx) {
    if (!tx) return 0;
    if (typeof tx.amount === 'number' && isFinite(tx.amount)) return tx.amount;
    if (typeof tx.amountCents === 'number' && isFinite(tx.amountCents)) return tx.amountCents / 100;
    var p = parseFloat(tx.amount);
    return isFinite(p) ? p : 0;
  }

  function monthOf(tx) {
    var d = (tx && (tx.date || tx.occurredOn || tx.dateISO || tx.createdAt)) || '';
    return String(d).slice(0, 7);
  }

  function typeOf(tx) {
    var t = tx && (tx.type || tx.kind);
    return t === 'income' ? 'income' : 'expense';
  }

  function totals(state, month) {
    month = month || currentMonth();
    var txs = (state && state.transactions) || [], i;
    var income = 0, spending = 0, count = 0;
    for (i = 0; i < txs.length; i++) {
      var t = txs[i];
      if (!t) continue;
      if (month !== 'all' && monthOf(t) !== month) continue;
      var amt = Math.abs(amountOf(t));
      if (typeOf(t) === 'income') income += amt; else spending += amt;
      count++;
    }
    income = r2(income);
    spending = r2(spending);
    var balance = r2(income - spending);
    var rate = income > 0 ? (balance / income) * 100 : null;
    return {
      income: income,
      spending: spending,
      balance: balance,
      count: count,
      savingsRate: rate === null ? null : Math.round(rate * 10) / 10,
      savingsRateText: rate === null ? '\u2014' : (Math.round(rate * 10) / 10) + '%'
    };
  }

  function compare(state, month) {
    var prev = shiftMonth(month, -1);
    var a = totals(state, month), b = totals(state, prev);
    return {
      prev: prev,
      prevTotals: b,
      incomeDelta: r2(a.income - b.income),
      spendingDelta: r2(a.spending - b.spending),
      incomePct: b.income > 0 ? Math.round(((a.income - b.income) / b.income) * 1000) / 10 : null,
      spendingPct: b.spending > 0 ? Math.round(((a.spending - b.spending) / b.spending) * 1000) / 10 : null
    };
  }

  var CSS = [
    '.bbo-panel{background:var(--card,#fff);border:1px solid var(--line,#e3e7ec);border-radius:14px;padding:14px;color:var(--fg,#1b2430)}',
    '.bbo-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}',
    '.bbo-top h2{font-size:.95rem;margin:0;font-weight:650}',
    '.bbo-monthnav{margin-left:auto;display:inline-flex;align-items:center;gap:2px;border:1px solid var(--line,#e3e7ec);border-radius:8px;padding:2px}',
    '.bbo-navbtn{border:0;background:transparent;color:var(--fg,#1b2430);cursor:pointer;font:inherit;font-size:1rem;line-height:1;padding:4px 7px;border-radius:6px}',
    '.bbo-navbtn:hover{background:var(--wash,#f1f4f7)}',
    '.bbo-monthlabel{font-size:.8rem;font-weight:600;min-width:7.5em;text-align:center;font-variant-numeric:tabular-nums}',
    '.bbo-kpis{display:grid;grid-template-columns:1fr 1fr;gap:8px}',
    '@media(min-width:640px){.bbo-kpis{grid-template-columns:repeat(4,1fr)}}',
    '.bbo-kpi{border:1px solid var(--line,#e8ecf1);border-radius:10px;padding:9px 10px;min-width:0}',
    '.bbo-kpi-label{margin:0;font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted,#5d6b7a)}',
    '.bbo-kpi-value{margin:3px 0 0;font-size:1.05rem;font-weight:700;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
    '.bbo-kpi .bbo-sub{display:block;margin-top:3px;font-size:.76rem;font-weight:500;color:var(--muted,#5d6b7a)}',
    '.bbo-good{color:var(--ok,#2f6f6a)}',
    '.bbo-bad{color:var(--danger,#b23a2e)}',
    '.bbo-foot{margin:10px 0 0;font-size:.78rem;color:var(--muted,#5d6b7a)}',
    '.bbo-empty{margin:10px 0 0;font-size:.85rem;color:var(--muted,#5d6b7a)}',
    '.bbo-bar{height:8px;border-radius:4px;background:var(--line,#e8ecf1);margin-top:12px;overflow:hidden}',
    '.bbo-bar span{display:block;height:100%;background:var(--accent,#2f6f6a);border-radius:4px}'
  ].join('');

  function ensureStyle(doc) {
    if (!doc || !doc.getElementById) return;
    if (doc.getElementById('bbo-style')) return;
    var el = doc.createElement('style');
    el.id = 'bbo-style';
    el.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(el);
  }

  function deltaText(delta, pct, cur, lowerIsBetter) {
    if (!isFinite(delta) || delta === 0) return 'same as last month';
    var dir = delta > 0 ? 'more' : 'less';
    var good = lowerIsBetter ? delta < 0 : delta > 0;
    var pctText = (pct === null || !isFinite(pct)) ? '' : ' (' + Math.abs(pct) + '%)';
    return '<span class="' + (good ? 'bbo-good' : 'bbo-bad') + '">' + esc(money(Math.abs(delta), cur)) + ' ' + dir +
      ' than last month' + pctText + '</span>';
  }

  function asOpts(arg, state) {
    var o = {};
    if (arg && typeof arg === 'object') {
      if (/^\d{4}-\d{2}$/.test(String(arg.month || ''))) o.month = arg.month;
      if (arg.currency) o.currency = arg.currency;
    }
    if (state && state.settings && /^\d{4}-\d{2}$/.test(String(state.settings.month || ''))) {
      o.month = state.settings.month;
    }
    if (o.month) core().month = o.month;
    return o;
  }

  function goalsSaved(state) {
    var goals = (state && state.goals) || [], total = 0;
    for (var i = 0; i < goals.length; i++) {
      var n = Number(goals[i] && goals[i].saved);
      if (isFinite(n) && n > 0) total += n;
    }
    return r2(total);
  }

  function render(rootEl, state, opts) {
    if (!rootEl) return;
    opts = asOpts(opts, state);
    state = state || getState();
    var doc = rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    ensureStyle(doc);
    var cur = currencyOf(state, opts);
    var month = getMonth(opts);
    var t = totals(state, month);
    var c = compare(state, month);
    var budgets = (typeof root !== 'undefined' && root.Budgets) ? root.Budgets : null;
    var bsum = null;
    if (budgets && typeof budgets.summary === 'function') {
      try { bsum = budgets.summary(state, month); } catch (e) { bsum = null; }
    }

    var budgetLine = '';
    if (bsum && bsum.tracked > 0) {
      budgetLine = bsum.overCount
        ? '<span class="bbo-bad">' + bsum.overCount + ' of ' + bsum.tracked + ' budgets over target (' +
          esc(money(bsum.over, cur)) + ' over)</span>'
        : '<span class="bbo-good">All ' + bsum.tracked + ' budgets within target</span>';
    } else {
      budgetLine = 'No budgets set for this month yet';
    }

    var rateWidth = t.savingsRate === null ? 0 : Math.max(0, Math.min(100, t.savingsRate));
    var empty = t.count === 0;

    rootEl.innerHTML = '<section class="bbo-panel" data-testid="overview-panel">' +
      '<div class="bbo-top"><h2>Monthly overview</h2>' +
      '<span class="bbo-monthnav">' +
      '<button type="button" class="bbo-navbtn" data-testid="month-prev" aria-label="Previous month">&#8249;</button>' +
      '<span class="bbo-monthlabel" data-testid="month-label" aria-live="polite">' + esc(monthLabel(month)) + '</span>' +
      '<button type="button" class="bbo-navbtn" data-testid="month-next" aria-label="Next month">&#8250;</button>' +
      '</span></div>' +
      '<div class="bbo-kpis">' +
      '<div class="bbo-kpi"><div class="bbo-kpi-label">Income</div><div class="bbo-kpi-value" data-testid="overview-income">' + esc(money(t.income, cur)) + '</div>' +
      '<span class="bbo-sub">' + deltaText(c.incomeDelta, c.incomePct, cur, false) + '</span></div>' +
      '<div class="bbo-kpi"><div class="bbo-kpi-label">Spending</div><div class="bbo-kpi-value" data-testid="overview-spending">' + esc(money(t.spending, cur)) + '</div>' +
      '<span class="bbo-sub">' + deltaText(c.spendingDelta, c.spendingPct, cur, true) + '</span></div>' +
      '<div class="bbo-kpi"><div class="bbo-kpi-label">Balance</div><div class="bbo-kpi-value ' + (t.balance < 0 ? 'bbo-bad' : '') + '" data-testid="overview-balance">' +
      esc(money(t.balance, cur)) + '</div><span class="bbo-sub">income minus spending</span></div>' +
      '<div class="bbo-kpi"><div class="bbo-kpi-label">Savings</div><div class="bbo-kpi-value" data-testid="overview-savings">' + esc(money(goalsSaved(state), cur)) + '</div>' +
      '<span class="bbo-sub">set aside in savings goals, <span data-testid="savings-rate">' + esc(t.savingsRateText) + '</span> of income kept</span></div>' +
      '</div>' +
      '<div class="bbo-bar" role="img" aria-label="' + esc('Savings rate ' + t.savingsRateText) + '"><span style="width:' + rateWidth + '%"></span></div>' +
      '<p class="bbo-foot">' + budgetLine + ' &middot; ' + t.count + ' transaction' + (t.count === 1 ? '' : 's') + ' in ' + esc(monthLabel(month)) + '</p>' +
      (empty ? '<p class="bbo-empty">No transactions in ' + esc(monthLabel(month)) + '. Add income or an expense to see the month fill in.</p>' : '') +
      '</section>';

    rootEl.__bboState = state;
    rootEl.__bboOpts = opts;
    rootEl.__bboMonth = month;
    if (!rootEl.__bboWired) { rootEl.__bboWired = true; wire(rootEl); }
  }

  /* one listener per root; the month it moves from is the one last rendered */
  function wire(rootEl) {
    rootEl.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var from = rootEl.__bboMonth || getMonth(rootEl.__bboOpts);
      var next = null;
      if (t.closest('[data-testid="month-prev"]')) next = shiftMonth(from, -1);
      if (t.closest('[data-testid="month-next"]')) next = shiftMonth(from, 1);
      if (!next) return;
      var c = core();
      c.month = next;
      if (typeof root !== 'undefined' && root.Budgets && typeof root.Budgets.setMonth === 'function') {
        try { root.Budgets.setMonth(next); } catch (e) { /* ignore */ }
      }
      try {
        if (typeof window !== 'undefined' && window.dispatchEvent && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('budget:month', { detail: { month: next } }));
          window.dispatchEvent(new CustomEvent('budget:change', { detail: { month: next } }));
        }
      } catch (e) { /* ignore */ }
      render(rootEl, rootEl.__bboState, rootEl.__bboOpts);
    });
  }

  function getState() {
    var names = ['AHB', 'BudgetApp', 'Store', 'store', 'BudgetStore', 'App', 'app'];
    for (var i = 0; i < names.length; i++) {
      var c = (typeof globalThis !== 'undefined') ? globalThis[names[i]] : null;
      if (!c) continue;
      var holder = c.core || c;
      var read = typeof holder.readState === 'function' ? holder.readState
        : (typeof holder.getState === 'function' ? holder.getState : null);
      if (read) {
        try { var s = read.call(holder); if (s && s.transactions) return s; } catch (e) { /* ignore */ }
      }
      if (holder.state && holder.state.transactions) return holder.state;
    }
    try {
      if (typeof localStorage !== 'undefined') {
        for (var k = 0; k < localStorage.length; k++) {
          var key = localStorage.key(k), raw = key ? localStorage.getItem(key) : null;
          if (typeof raw !== 'string' || raw.charAt(0) !== '{') continue;
          var o = JSON.parse(raw);
          if (o && Array.isArray(o.transactions)) return o;
          if (o && o.state && Array.isArray(o.state.transactions)) return o.state;
        }
      }
    } catch (e) { /* ignore */ }
    return { transactions: [], categories: [], budgets: {} };
  }

  function mount(rootEl, opts) {
    var paint = function () { render(rootEl, getState(), opts); };
    paint();
    var offs = [];
    var store = null, names = ['AHB', 'BudgetApp', 'Store', 'store', 'BudgetStore'];
    for (var i = 0; i < names.length; i++) {
      var c = (typeof globalThis !== 'undefined') ? globalThis[names[i]] : null;
      if (!c) continue;
      if (c.core && typeof c.core.subscribe === 'function') { store = c.core; break; }
      if (typeof c.subscribe === 'function') { store = c; break; }
    }
    if (store) {
      try {
        var un = store.subscribe(function () { paint(); });
        if (typeof un === 'function') offs.push(un);
      } catch (e) { /* ignore */ }
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
      ['ahb:changed', 'budget:change', 'budget:month', 'budget:refresh'].forEach(function (ev) {
        var h = function () { paint(); };
        window.addEventListener(ev, h);
        offs.push(function () { window.removeEventListener(ev, h); });
      });
    }
    return {
      refresh: paint,
      destroy: function () { offs.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); }
    };
  }

  function registerOverview() {
    var app = (typeof globalThis !== 'undefined') ? globalThis.RuledApp : null;
    if (!app || typeof app.register !== 'function') return false;
    if (app.__bboRegistered) return true;
    app.__bboRegistered = true;
    try { app.register('ov-stats', { render: render }); } catch (e) { /* shell keeps its own */ }
    return true;
  }

  function autoRegisterOverview() {
    if (registerOverview()) return;
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', registerOverview);
      document.addEventListener('ahb:mount', registerOverview);
    }
  }
  autoRegisterOverview();

  return {
    totals: totals,
    compare: compare,
    shiftMonth: shiftMonth,
    monthLabel: monthLabel,
    currentMonth: currentMonth,
    getMonth: getMonth,
    money: money,
    render: render,
    mount: mount,
    getState: getState
  };
});

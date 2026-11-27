/* Ruled — household ledger
 * app shell: identity, hash router, section nav, month control, dialog, toasts,
 * the module contract, and a complete built-in renderer for every view.
 *
 * ---------------------------------------------------------------------------
 * CONTRACT (what another app/js/*.js module can rely on)
 * ---------------------------------------------------------------------------
 * globalThis.RuledApp = {
 *   name, version,
 *   bus: { on(type, fn) -> off, off(type, fn), once(type, fn), emit(type, detail) -> listenerCount },
 *   get state(),                       // the live state object; treat it as read-only
 *   commit(mutator, reason),           // mutator(state) may mutate and/or return a new state
 *   register(mount, spec),             // spec = { render(root, state, ctx), view? }
 *   mounts,                            // array of mount names present in the current view
 *   route(), go(routeId), refresh(mount?),
 *   openTransactionForm(txn?), deleteTransaction(id), setMonth(ym),
 *   util: { money, monthLabel, todayISO, monthOf, addMonths, formatDay, uid, esc, clamp },
 *   noteMissing(path)                  // called from an <script onerror> in index.html
 * }
 *
 * Mount points (data-mount="…") rendered per route. A module calls
 * RuledApp.register('txn-list', { render }) to take one over; the shell's own
 * renderer is used when nobody registers. A registered renderer is re-run on
 * every state change unless it set spec.live === false.
 *
 *   overview     : ov-stats, ov-chart, ov-categories, ov-budgets, ov-recent
 *   transactions : txn-filters, txn-list, txn-budgets
 *   budgets      : budget-summary, budget-list
 *   goals        : goal-list
 *   bills        : bill-list
 *   data         : data-panel
 *   every route  : view-actions
 *
 * render(root, state, ctx) gets the mount element, the state, and ctx =
 *   { bus, util, route, commit, refresh, toast, empty, openTransactionForm }.
 *
 * Events on the bus:
 *   'route:change'  { route, previous }
 *   'month:change'  { month }
 *   'state:change'  { reason }
 *   'txn:submit'    { draft }   — return a truthy value from a listener to own the
 *                                 write; if no listener does, the shell writes it
 *   'data:clear', 'data:import' { state }
 * ---------------------------------------------------------------------------
 */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  var STORAGE_KEY = 'ruled.ledger.v1';
  var SHELL = 'Ruled';

  /* ---------------------------------------------------------------- helpers */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
  function uid(prefix) {
    var rnd;
    try {
      rnd = (self.crypto && self.crypto.getRandomValues)
        ? Array.prototype.map.call(self.crypto.getRandomValues(new Uint8Array(6)), function (b) {
            return b.toString(16).padStart(2, '0');
          }).join('')
        : Math.random().toString(16).slice(2, 14);
    } catch (err) { rnd = String(Date.now()); }
    return (prefix || 'id') + '-' + rnd;
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function monthOf(iso) { return String(iso || '').slice(0, 7); }
  function currentMonth() { return monthOf(todayISO()); }
  function addMonths(ym, delta) {
    var parts = String(ym).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1 + Number(delta), 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }
  function monthRange(ym) {
    var parts = String(ym).split('-');
    var last = new Date(Number(parts[0]), Number(parts[1]), 0).getDate();
    return { from: ym + '-01', to: ym + '-' + pad2(last) };
  }
  function locale() { return (state && state.settings && state.settings.locale) || 'en-US'; }
  function currency() { return (state && state.settings && state.settings.currency) || 'USD'; }

  function money(amount, opts) {
    var value = Number(amount) || 0;
    var o = opts || {};
    try {
      return new Intl.NumberFormat(locale(), {
        style: 'currency', currency: currency(),
        minimumFractionDigits: o.round === false ? 0 : 2,
        maximumFractionDigits: o.round === false ? 0 : 2
      }).format(value);
    } catch (err) {
      return String(Math.round(value * 100) / 100);
    }
  }
  function moneyShort(amount) {
    var v = Number(amount) || 0;
    var abs = Math.abs(v);
    if (abs >= 1000) {
      var unit = abs >= 1000000 ? 1000000 : 1000;
      var suffix = unit === 1000000 ? 'M' : 'k';
      var scaled = v / unit;
      return (Math.abs(scaled) >= 10 ? Math.round(scaled) : Math.round(scaled * 10) / 10) + suffix;
    }
    return String(Math.round(v));
  }
  function monthLabel(ym) {
    var parts = String(ym).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
    try {
      return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(d);
    } catch (err) { return ym; }
  }
  function monthShort(ym) {
    var parts = String(ym).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
    try {
      return new Intl.DateTimeFormat(locale(), { month: 'short' }).format(d);
    } catch (err) { return ym.slice(5); }
  }
  function formatDay(iso) {
    if (!iso) return '';
    var parts = String(iso).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(d);
    } catch (err) { return String(iso); }
  }
  function sum(list, pick) {
    var total = 0;
    for (var i = 0; i < list.length; i += 1) total += Number(pick(list[i])) || 0;
    return round2(total);
  }

  /* ------------------------------------------------------------------- bus */

  var registryBus = Object.create(null);

  function on(type, fn) {
    if (typeof fn !== 'function') return function () {};
    (registryBus[type] || (registryBus[type] = [])).push(fn);
    return function () { off(type, fn); };
  }
  function off(type, fn) {
    var list = registryBus[type];
    if (!list) return;
    var i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  function once(type, fn) {
    var un = on(type, function (detail) { un(); fn(detail); });
    return un;
  }
  function emit(type, detail) {
    var list = registryBus[type];
    if (!list || !list.length) return 0;
    var copy = list.slice();
    for (var i = 0; i < copy.length; i += 1) {
      try { copy[i](detail); } catch (err) { report(err, 'listener for ' + type); }
    }
    return copy.length;
  }
  var bus = { on: on, off: off, once: once, emit: emit };

  /* ----------------------------------------------------------------- state */

  var DEFAULT_CATEGORIES = [
    { id: 'cat-housing', name: 'Housing', kind: 'expense', color: '#2f6f5b' },
    { id: 'cat-groceries', name: 'Groceries', kind: 'expense', color: '#7a8f3a' },
    { id: 'cat-transport', name: 'Transport', kind: 'expense', color: '#3f6d8f' },
    { id: 'cat-utilities', name: 'Utilities', kind: 'expense', color: '#8a6113' },
    { id: 'cat-health', name: 'Health', kind: 'expense', color: '#9a5b6e' },
    { id: 'cat-kids', name: 'Kids and school', kind: 'expense', color: '#6a5f9e' },
    { id: 'cat-fun', name: 'Fun and eating out', kind: 'expense', color: '#b3423a' },
    { id: 'cat-household', name: 'Household bits', kind: 'expense', color: '#5f7a70' },
    { id: 'cat-income', name: 'Income', kind: 'income', color: '#17614e' },
    { id: 'cat-other', name: 'Other', kind: 'expense', color: '#79847c' }
  ];

  var state = null;
  var storeBridge = null;

  function blankState() {
    return {
      version: 1,
      settings: { currency: 'USD', locale: 'en-US', sample: false, month: currentMonth() },
      categories: DEFAULT_CATEGORIES.map(function (c) { return Object.assign({}, c); }),
      transactions: [],
      budgets: {},
      goals: [],
      bills: []
    };
  }

  function numOr(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : fallback;
  }

  function normalize(raw) {
    var base = blankState();
    var src = raw && typeof raw === 'object' ? raw : {};
    var out = Object.assign({}, base, src);
    out.settings = Object.assign({}, base.settings, src.settings || {});
    if (!/^\d{4}-\d{2}$/.test(String(out.settings.month || ''))) out.settings.month = currentMonth();
    if (!out.settings.currency) out.settings.currency = 'USD';
    if (!out.settings.locale) out.settings.locale = 'en-US';
    out.settings.sample = !!(out.settings.sample || (src.meta && src.meta.sample) || src.sample);
    out.categories = Array.isArray(src.categories) ? src.categories.filter(function (c) {
      return c && c.id && c.name;
    }).map(function (c) {
      return {
        id: String(c.id), name: String(c.name),
        kind: c.kind === 'income' ? 'income' : 'expense',
        color: /^#[0-9a-f]{3,8}$/i.test(String(c.color || '')) ? c.color : '#79847c',
        archived: !!c.archived
      };
    }) : base.categories;
    out.transactions = Array.isArray(src.transactions) ? src.transactions.filter(function (t) {
      return t && t.date && isFinite(Number(t.amount));
    }).map(function (t) {
      return {
        id: String(t.id || uid('txn')),
        type: t.type === 'income' ? 'income' : 'expense',
        amount: round2(Math.abs(Number(t.amount)) || 0),
        categoryId: String(t.categoryId || t.category || 'cat-other'),
        date: String(t.date),
        note: String(t.note || '')
      };
    }) : [];
    out.budgets = (src.budgets && typeof src.budgets === 'object' && !Array.isArray(src.budgets))
      ? src.budgets : {};
    out.goals = Array.isArray(src.goals) ? src.goals.filter(function (g) { return g && g.name; }).map(function (g) {
      return {
        id: String(g.id || uid('goal')),
        name: String(g.name),
        target: round2(Math.abs(numOr(g.target, 0))),
        saved: round2(Math.abs(numOr(g.saved, 0))),
        deadline: g.deadline ? String(g.deadline) : ''
      };
    }) : [];
    out.bills = Array.isArray(src.bills) ? src.bills.filter(function (b) { return b && b.name; }).map(function (b) {
      return {
        id: String(b.id || uid('bill')),
        name: String(b.name),
        amount: round2(Math.abs(numOr(b.amount, 0))),
        categoryId: String(b.categoryId || 'cat-utilities'),
        dueDay: clamp(Math.round(numOr(b.dueDay, 1)), 1, 31),
        active: b.active !== false,
        lastPaid: b.lastPaid ? String(b.lastPaid) : ''
      };
    }) : [];
    return out;
  }

  function readRaw() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (err) { return null; }
  }

  function detectBridge() {
    var candidate = globalThis.RuledStore || globalThis.ruledStore;
    if (!candidate || typeof candidate !== 'object') return null;
    var get = candidate.getState || candidate.load || candidate.read || candidate.state;
    var set = candidate.setState || candidate.save || candidate.write || candidate.commit;
    if (typeof get !== 'function') return null;
    return {
      get: function () { try { return get.call(candidate); } catch (err) { return null; } },
      set: function (next) { try { if (typeof set === 'function') set.call(candidate, next); } catch (err) { report(err, 'store.save'); } },
      subscribe: typeof candidate.subscribe === 'function' ? candidate.subscribe.bind(candidate) : null,
      name: candidate.name || 'RuledStore'
    };
  }

  var VISIT_KEY = 'ruled.visited';

  /* A first visit has no marker. The marker is written once and never removed,
     so clearing the ledger from the Data tab gives an empty ledger that stays
     empty on the next visit instead of refilling itself with samples. */
  function isFirstVisit() {
    try { return !localStorage.getItem(VISIT_KEY); } catch (err) { return false; }
  }

  function markVisited() {
    try { localStorage.setItem(VISIT_KEY, '1'); } catch (err) { /* private mode: just skip */ }
  }

  function isEmptyLedger() {
    return !state.transactions.length && !state.goals.length && !state.bills.length &&
      !(state.budgets && Object.keys(state.budgets).length);
  }

  function loadState() {
    storeBridge = detectBridge();
    var raw = null;
    if (storeBridge) raw = storeBridge.get();
    if (!raw) raw = readRaw();
    var next = normalize(raw);
    if (!Array.isArray(next.categories) || next.categories.length === 0) next.categories = blankState().categories;
    return next;
  }

  function persist() {
    if (storeBridge) storeBridge.set(state);
    var payload;
    try { payload = JSON.stringify(state); } catch (err) { return; }
    try {
      localStorage.setItem(STORAGE_KEY, payload);
    } catch (err) {
      toast('This browser would not let Ruled save. Export a backup before you close the tab.', 'warn');
    }
  }

  function commit(mutator, reason) {
    if (typeof mutator !== 'function') return state;
    var result = mutator(state);
    if (result && typeof result === 'object' && result !== state) state = normalize(result);
    persist();
    emit('state:change', { reason: reason || 'commit' });
    refreshAll();
    return state;
  }

  /* ------------------------------------------------------------------ views */

  var ROUTES = [
    { id: 'overview', nav: 'Overview', kicker: 'On the record', title: 'This month' },
    { id: 'transactions', nav: 'Transactions', kicker: 'Money in and out', title: 'Transactions' },
    { id: 'budgets', nav: 'Budgets', kicker: 'Planned against actual', title: 'Budgets' },
    { id: 'goals', nav: 'Goals', kicker: 'Putting money aside', title: 'Savings goals' },
    { id: 'bills', nav: 'Bills', kicker: 'The regular ones', title: 'Bills' },
    { id: 'data', nav: 'Data', kicker: 'Yours to keep', title: 'Your data' }
  ];

  function routeIds() { return ROUTES.map(function (r) { return r.id; }); }
  function routeDef(id) {
    for (var i = 0; i < ROUTES.length; i += 1) if (ROUTES[i].id === id) return ROUTES[i];
    return ROUTES[0];
  }

  function parseHash() {
    var raw = String(location.hash || '').replace(/^#\/?/, '').split('?')[0];
    return routeIds().indexOf(raw) >= 0 ? raw : 'overview';
  }

  var VIEW_BODIES = {
    overview: [
      '<div data-mount="ov-stats"></div>',
      '<div data-mount="ov-chart"></div>',
      '<section class="card card--flush">',
      '  <header class="card-head card-head--pad"><h2 class="card-title">Budget check</h2>',
      '    <a class="card-link" href="#/budgets">Set a budget</a></header>',
      '  <div data-mount="ov-budgets"></div>',
      '</section>',
      '<section class="card card--flush">',
      '  <header class="card-head card-head--pad"><h2 class="card-title">Latest entries</h2>',
      '    <a class="card-link" href="#/transactions">See all</a></header>',
      '  <div data-mount="ov-recent"></div>',
      '</section>'
    ].join('\n'),
    transactions: [
      '<div data-mount="txn-filters"></div>',
      '<div class="two-col two-col--rail">',
      '  <section class="card card--flush">',
      '    <header class="card-head card-head--pad"><h2 class="card-title">The ledger</h2>',
      '      <p class="card-sub" data-txn-count></p></header>',
      '    <div data-mount="txn-list"></div>',
      '  </section>',
      '  <aside class="card card--flush" aria-label="Budget check">',
      '    <header class="card-head card-head--pad"><h2 class="card-title">Budget check</h2>',
      '      <a class="card-link" href="#/budgets">Edit budgets</a></header>',
      '    <div data-mount="txn-budgets"></div>',
      '  </aside>',
      '</div>'
    ].join('\n'),
    budgets: [
      '<div data-mount="budget-summary"></div>',
      '<section class="card card--flush">',
      '  <header class="card-head card-head--pad"><h2 class="card-title">Budget by category</h2>',
      '    <p class="card-sub">A blank budget means you are not tracking that category</p></header>',
      '  <div data-mount="budget-list"></div>',
      '</section>',
      '<section class="card">',
      '  <header class="card-head"><h2 class="card-title">Categories</h2>',
      '    <p class="card-sub">Rename, retire or add the buckets you sort money into</p></header>',
      '  <div data-mount="category-manager" id="category-manager"></div>',
      '</section>'
    ].join('\n'),
    goals: [ '<div data-mount="goal-list"></div>' ].join('\n'),
    bills: [
      '<div data-mount="bill-list"></div>'
    ].join('\n'),
    data: [ '<div data-mount="data-panel"></div>' ].join('\n')
  };

  var registry = Object.create(null);
  var missingModules = [];

  function register(mount, spec) {
    if (!mount) return;
    var entry = typeof spec === 'function' ? { render: spec } : (spec || {});
    if (typeof entry.render !== 'function') return;
    registry[mount] = entry;
    if (viewMounted) refresh(mount);
  }

  function noteMissing(path) {
    if (missingModules.indexOf(path) < 0) missingModules.push(path);
  }

  /* -------------------------------------------------------------- fallbacks */
  /* Every mount below has a working built-in renderer so the app is complete
     on its own; a registered module simply takes the mount over. */

  function emptyState(opts) {
    var o = opts || {};
    return '<div class="empty" data-testid="empty-state">' +
      '<svg class="empty-art" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<rect x="6" y="7" width="36" height="34" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
      '<path d="M6 17h36M14 7v10M14 25h14M14 32h9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
      '<p class="empty-title">' + esc(o.title || 'Nothing here yet') + '</p>' +
      '<p class="empty-hint">' + esc(o.hint || '') + '</p>' +
      (o.actions ? '<div class="empty-actions">' + o.actions + '</div>' : '') +
      '</div>';
  }

  function monthTransactions(month) {
    return state.transactions.filter(function (t) { return monthOf(t.date) === month; });
  }

  function spentByCategory(month) {
    var map = Object.create(null);
    monthTransactions(month).forEach(function (t) {
      if (t.type !== 'expense') return;
      map[t.categoryId] = round2((map[t.categoryId] || 0) + t.amount);
    });
    return map;
  }

  function categoryById(id) {
    for (var i = 0; i < state.categories.length; i += 1) if (state.categories[i].id === id) return state.categories[i];
    return { id: id, name: 'Uncategorised', color: '#79847c', kind: 'expense' };
  }

  function monthBudgetMap(month) {
    var raw = state.budgets;
    var out = Object.create(null);
    if (!raw) return out;
    if (Array.isArray(raw)) {
      raw.forEach(function (b) {
        if (!b) return;
        if (b.month && b.month !== month) return;
        out[String(b.categoryId)] = round2(Math.abs(Number(b.amount) || 0));
      });
      return out;
    }
    if (raw[month] && typeof raw[month] === 'object') {
      Object.keys(raw[month]).forEach(function (key) {
        var n = Math.abs(Number(raw[month][key]) || 0);
        if (n > 0) out[key] = round2(n);
      });
      return out;
    }
    // tolerate a flat {categoryId: amount} map
    Object.keys(raw).forEach(function (key) {
      if (/^\d{4}-\d{2}$/.test(key)) return;
      var n = Math.abs(Number(raw[key]) || 0);
      if (n > 0) out[key] = round2(n);
    });
    return out;
  }

  function totals(list) {
    var income = sum(list.filter(function (t) { return t.type === 'income'; }), function (t) { return t.amount; });
    var spending = sum(list.filter(function (t) { return t.type === 'expense'; }), function (t) { return t.amount; });
    return { income: income, spending: spending, balance: round2(income - spending) };
  }

  function meter(fig) {
    var pct = fig.budget > 0 ? fig.spent / fig.budget : 0;
    var stateName = pct > 1 ? 'over' : (pct >= 0.85 ? 'warn' : 'ok');
    var width = clamp(pct * 100, 0, 100);
    var over = fig.spent - fig.budget;
    var footText = fig.budget > 0
      ? (over > 0 ? money(over) + ' over' : money(fig.budget - fig.spent) + ' left')
      : 'No budget set';
    return '<div class="meter">' +
      '<div class="meter-head"><span class="meter-name">' + esc(fig.name) + '</span>' +
      '<span class="meter-figures">' + esc(money(fig.spent)) + ' / ' + (fig.budget > 0 ? esc(money(fig.budget)) : '—') + '</span></div>' +
      '<div class="progress" data-testid="budget-progress" role="progressbar" aria-label="' + esc(fig.name + ': ' + money(fig.spent) + ' of ' + (fig.budget > 0 ? money(fig.budget) : 'no budget')) + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(width) + '">' +
      '<span class="progress-fill" data-state="' + stateName + '" style="width:' + width.toFixed(1) + '%"></span></div>' +
      '<div class="meter-foot" data-state="' + stateName + '"' + (over > 0 ? ' data-testid="budget-over"' : '') + '>' + esc(footText) + '</div>' +
      '</div>';
  }

  /* ---- overview ---- */

  function renderStats(node) {
    var month = state.settings.month;
    var list = monthTransactions(month);
    var t = totals(list);
    var savings = sum(state.goals, function (g) { return g.saved; });
    var rate = t.income > 0 ? Math.round((t.balance / t.income) * 100) : 0;
    node.innerHTML =
      '<div class="stats">' +
      '<div class="stat"><span class="stat-label">Income</span>' +
      '<span class="stat-value num amount--in" data-testid="overview-income">' + esc(money(t.income)) + '</span>' +
      '<span class="stat-meta">' + esc(list.filter(function (x) { return x.type === 'income'; }).length) + ' entries in</span></div>' +
      '<div class="stat"><span class="stat-label">Spending</span>' +
      '<span class="stat-value num" data-testid="overview-spending">' + esc(money(t.spending)) + '</span>' +
      '<span class="stat-meta">' + esc(list.filter(function (x) { return x.type === 'expense'; }).length) + ' entries out</span></div>' +
      '<div class="stat stat--key"><span class="stat-label">Balance</span>' +
      '<span class="stat-value num" data-testid="overview-balance">' + esc(money(t.balance)) + '</span>' +
      '<span class="stat-meta">' + (t.income > 0 ? esc(rate + '% of income kept') : 'Nothing in yet this month') + '</span></div>' +
      '<div class="stat"><span class="stat-label">Savings</span>' +
      '<span class="stat-value num amount--in" data-testid="overview-savings">' + esc(money(savings)) + '</span>' +
      '<span class="stat-meta">' + esc(state.goals.length ? 'across ' + state.goals.length + ' goal' + (state.goals.length === 1 ? '' : 's') : 'no goals yet') + '</span></div>' +
      '</div>';
  }

  function svgLineChart(series, labels, opts) {
    var o = opts || {};
    var w = 560, h = o.height || 190;
    var padL = 30, padR = 8, padT = 12, padB = 24;
    var innerW = w - padL - padR;
    var innerH = h - padT - padB;
    var peak = 1;
    series.forEach(function (s) { s.values.forEach(function (v) { peak = Math.max(peak, Number(v) || 0); }); });
    var top = Math.max(peak, 1);
    var step = labels.length > 1 ? innerW / labels.length : innerW;
    var barW = Math.min(14, step / (series.length + 1.4));
    var parts = [];
    parts.push('<svg class="chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(o.label || 'Chart') + '">');
    for (var g = 0; g <= 2; g += 1) {
      var gy = padT + innerH - (innerH * g) / 2;
      parts.push('<line class="chart-grid" x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + gy.toFixed(1) + '"/>');
      parts.push('<text class="chart-label" x="' + (padL - 5) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end">' + esc(moneyShort((top * g) / 2)) + '</text>');
    }
    labels.forEach(function (label, i) {
      var groupW = step;
      var startX = padL + groupW * i + groupW / 2 - (barW * series.length + 3 * (series.length - 1)) / 2;
      series.forEach(function (s, si) {
        var value = Number(s.values[i]) || 0;
        var bh = top > 0 ? (value / top) * innerH : 0;
        var x = startX + si * (barW + 3);
        var y = padT + innerH - bh;
        parts.push('<rect class="chart-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(bh, value > 0 ? 2 : 0).toFixed(1) + '" fill="' + s.color + '" fill-opacity="' + (si === 0 ? '.92' : '.5') + '"><title>' + esc(label + ': ' + money(value)) + '</title></rect>');
      });
      parts.push('<text class="chart-label" x="' + (padL + groupW * i + groupW / 2).toFixed(1) + '" y="' + (h - 6) + '" text-anchor="middle">' + esc(label) + '</text>');
    });
    parts.push('<line class="chart-axis" x1="' + padL + '" y1="' + (padT + innerH) + '" x2="' + (w - padR) + '" y2="' + (padT + innerH) + '"/>');
    parts.push('</svg>');
    return parts.join('');
  }

  function renderTrendChart(node) {
    var months = [];
    var m = state.settings.month;
    for (var i = 5; i >= 0; i -= 1) months.push(addMonths(m, -i));
    var income = months.map(function (ym) { return totals(monthTransactions(ym)).income; });
    var spending = months.map(function (ym) { return totals(monthTransactions(ym)).spending; });
    var hasAny = income.some(function (v) { return v > 0; }) || spending.some(function (v) { return v > 0; });
    if (!hasAny) {
      node.innerHTML = emptyState({
        title: 'No months to draw yet',
        hint: 'Add an entry and this chart fills in: money in against money out, six months at a time.',
        actions: '<button class="btn btn-primary btn-sm" type="button" data-action="add-transaction">Add an entry</button>'
      });
      return;
    }
    node.innerHTML =
      '<div class="two-col">' +
      '<section class="card"><header class="card-head"><h2 class="card-title">Six months at a glance</h2>' +
      '<p class="card-sub">Money in against money out</p></header>' +
      '<div data-testid="chart-trend">' +
      svgLineChart([
        { color: '#17614e', values: income },
        { color: '#b3423a', values: spending }
      ], months.map(monthShort), { label: 'Income and spending over six months' }) +
      '</div>' +
      '<div class="chart-legend"><span><i class="swatch" style="background:#17614e"></i>Money in</span>' +
      '<span><i class="swatch" style="background:#b3423a;opacity:.6"></i>Money out</span></div></section>' +
      '<section class="card"><header class="card-head"><h2 class="card-title">Where it went</h2>' +
      '<p class="card-sub">Spending by category</p></header>' +
      '<div data-testid="chart-categories"></div></section>' +
      '</div>';
    var cat = node.querySelector('[data-testid="chart-categories"]');
    if (cat) renderCategoryChart(cat);
  }

  function renderCategoryChart(node) {
    var month = state.settings.month;
    var spend = spentByCategory(month);
    var rows = Object.keys(spend).map(function (id) {
      return { id: id, name: categoryById(id).name, color: categoryById(id).color, value: spend[id] };
    }).sort(function (a, b) { return b.value - a.value; }).slice(0, 6);
    if (!rows.length) {
      node.innerHTML = emptyState({
        title: 'Nothing spent yet',
        hint: 'Once you log an expense this month, the split by category shows up here.'
      });
      return;
    }
    var w = 480, rowH = 26, padT = 4, labelW = 118, valueW = 62;
    var h = padT + rows.length * rowH + 6;
    var peak = rows[0].value || 1;
    var barMax = w - labelW - valueW - 8;
    var out = ['<svg class="chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Spending by category">'];
    rows.forEach(function (r, i) {
      var y = padT + i * rowH;
      var bw = Math.max(2, (r.value / peak) * barMax);
      out.push('<text class="chart-label" x="0" y="' + (y + 13) + '">' + esc(r.name.length > 18 ? r.name.slice(0, 17) + '…' : r.name) + '</text>');
      out.push('<rect x="' + labelW + '" y="' + (y + 4) + '" width="' + barMax + '" height="10" rx="5" fill="#efe8d7"/>');
      out.push('<rect x="' + labelW + '" y="' + (y + 4) + '" width="' + bw.toFixed(1) + '" height="10" rx="5" fill="' + esc(r.color) + '"/>');
      out.push('<text class="chart-value" x="' + (w - 2) + '" y="' + (y + 13) + '" text-anchor="end">' + esc(moneyShort(r.value)) + '</text>');
    });
    out.push('</svg>');
    node.innerHTML = out.join('');
  }

  function renderOverviewBudgets(node) {
    var month = state.settings.month;
    var budgets = monthBudgetMap(month);
    var spend = spentByCategory(month);
    var ids = Object.keys(budgets);
    if (!ids.length) {
      node.innerHTML = '<div class="card-note" style="padding:1rem">' +
        'No budgets for ' + esc(monthLabel(month)) + ' yet. ' +
        '<a href="#/budgets">Set one per category</a> and this becomes a live check against what you have spent.</div>';
      return;
    }
    ids.sort(function (a, b) { return (spend[b] || 0) / budgets[b] - (spend[a] || 0) / budgets[a]; });
    node.innerHTML = '<div class="stack stack--tight" style="padding:1rem">' + ids.map(function (id) {
      var cat = categoryById(id);
      return meter({ name: cat.name, spent: spend[id] || 0, budget: budgets[id] });
    }).join('') + '</div>';
  }

  function renderRecent(node) {
    var list = state.transactions.slice().sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    }).slice(0, 6);
    if (!list.length) {
      node.innerHTML = '<div style="padding:1rem">' + emptyState({
        title: 'The ledger is open and empty',
        hint: 'Add your first entry, or load the sample household to see how the screens fill up.',
        actions: '<button class="btn btn-primary btn-sm" type="button" data-action="add-transaction">Add an entry</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-testid="btn-load-sample" data-action="load-sample">Load sample data</button>'
      }) + '</div>';
      return;
    }
    node.innerHTML = '<div class="ledger">' + list.map(function (t) {
      var cat = categoryById(t.categoryId);
      return '<div class="ledger-row" data-testid="txn-row" data-id="' + esc(t.id) + '">' +
        '<div class="ledger-main"><span class="ledger-title">' + esc(t.note || cat.name) + '</span>' +
        '<span class="ledger-meta"><i class="swatch" style="background:' + esc(cat.color) + '"></i><span>' + esc(cat.name) + '</span>' +
        '<span class="dot-sep">' + esc(formatDay(t.date)) + '</span></span></div>' +
        '<div class="ledger-side"><span class="ledger-amount ' + (t.type === 'income' ? 'amount--in' : 'amount--out') + '">' +
        (t.type === 'income' ? '+' : '−') + esc(money(t.amount)) + '</span>' +
        '<div class="ledger-actions">' +
        '<button class="icon-btn" type="button" data-testid="btn-edit-txn" data-edit-txn="' + esc(t.id) + '" aria-label="Edit ' + esc(t.note || cat.name) + '">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></button>' +
        '<button class="icon-btn icon-btn--danger" type="button" data-testid="btn-delete-txn" data-delete-txn="' + esc(t.id) + '" aria-label="Delete ' + esc(t.note || cat.name) + '">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9 7V4.5h6V7M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>' +
        '</div></div></div>';
    }).join('') + '</div>';
  }

  /* ---- transactions ---- */

  var filters = { q: '', type: 'all', category: 'all', from: '', to: '' };

  function renderFilters(node) {
    var catOptions = ['<option value="all">All categories</option>'].concat(state.categories.map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>';
    })).join('');
    node.innerHTML =
      '<div class="filters">' +
      '<div class="filter-grid">' +
      '<label class="field filter-search"><span class="field-label">Search</span>' +
      '<span class="search-wrap"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>' +
      '<input class="input" type="search" data-testid="search-input" name="q" placeholder="Note, category or amount" value="' + esc(filters.q) + '" autocomplete="off" /></span></label>' +
      '<label class="field"><span class="field-label">Kind</span><select class="input" data-testid="filter-type" name="type">' +
      '<option value="all"' + (filters.type === 'all' ? ' selected' : '') + '>Everything</option>' +
      '<option value="income"' + (filters.type === 'income' ? ' selected' : '') + '>Income</option>' +
      '<option value="expense"' + (filters.type === 'expense' ? ' selected' : '') + '>Expenses</option></select></label>' +
      '<label class="field"><span class="field-label">Category</span><select class="input" data-testid="filter-category" name="category">' + catOptions + '</select></label>' +
      '<label class="field"><span class="field-label">From</span><input class="input" type="date" data-testid="filter-from" name="from" value="' + esc(filters.from) + '" /></label>' +
      '<label class="field"><span class="field-label">To</span><input class="input" type="date" data-testid="filter-to" name="to" value="' + esc(filters.to) + '" /></label>' +
      '</div>' +
      '<div class="filter-foot"><span data-filter-count></span>' +
      '<button class="btn btn-quiet btn-sm" type="button" data-action="clear-filters">Clear filters</button></div>' +
      '</div>';
    var catSel = $('[data-testid="filter-category"]', node);
    if (catSel) catSel.value = filters.category;
  }

  function filteredTransactions() {
    var q = filters.q.trim().toLowerCase();
    return state.transactions.filter(function (t) {
      if (filters.type !== 'all' && t.type !== filters.type) return false;
      if (filters.category !== 'all' && t.categoryId !== filters.category) return false;
      if (filters.from && t.date < filters.from) return false;
      if (filters.to && t.date > filters.to) return false;
      if (q) {
        var hay = (t.note + ' ' + categoryById(t.categoryId).name + ' ' + t.amount + ' ' + t.date).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) {
      if (a.date === b.date) return a.id < b.id ? 1 : -1;
      return a.date < b.date ? 1 : -1;
    });
  }

  function renderTxnList(node) {
    var list = filteredTransactions();
    var countNode = $('[data-txn-count]');
    if (countNode) {
      countNode.textContent = state.transactions.length
        ? list.length + ' of ' + state.transactions.length + ' entries'
        : 'Nothing logged yet';
    }
    var countFoot = $('[data-filter-count]');
    if (countFoot) {
      var t = totals(list);
      countFoot.textContent = list.length
        ? list.length + ' shown · in ' + money(t.income) + ' · out ' + money(t.spending)
        : 'No entries match these filters';
    }
    if (!state.transactions.length) {
      node.innerHTML = '<div style="padding:1rem">' + emptyState({
        title: 'Nothing in the ledger yet',
        hint: 'Log what came in and what went out. Ruled keeps it on this device and works offline.',
        actions: '<button class="btn btn-primary btn-sm" type="button" data-action="add-transaction">Add the first entry</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-testid="btn-load-sample" data-action="load-sample">Load sample data</button>'
      }) + '</div>';
      return;
    }
    if (!list.length) {
      node.innerHTML = '<div style="padding:1rem">' + emptyState({
        title: 'No entries match',
        hint: 'Try a wider date range, another category, or clear the search box.',
        actions: '<button class="btn btn-ghost btn-sm" type="button" data-action="clear-filters">Clear filters</button>'
      }) + '</div>';
      return;
    }
    var groups = [];
    list.forEach(function (t) {
      var m = monthOf(t.date);
      var last = groups[groups.length - 1];
      if (!last || last.month !== m) { last = { month: m, items: [] }; groups.push(last); }
      last.items.push(t);
    });
    node.innerHTML = groups.map(function (g) {
      var gt = totals(g.items);
      return '<div class="ledger-group"><div class="ledger-group-head"><span>' + esc(monthLabel(g.month)) + '</span>' +
        '<span class="num">' + (gt.balance >= 0 ? '+' : '') + esc(money(gt.balance)) + '</span></div>' +
        '<div class="ledger">' + g.items.map(function (t) {
          var cat = categoryById(t.categoryId);
          return '<div class="ledger-row" data-testid="txn-row" data-id="' + esc(t.id) + '">' +
            '<div class="ledger-main"><span class="ledger-title">' + esc(t.note || cat.name) + '</span>' +
            '<span class="ledger-meta"><i class="swatch" style="background:' + esc(cat.color) + '"></i><span>' + esc(cat.name) + '</span>' +
            '<span class="dot-sep">' + esc(formatDay(t.date)) + '</span></span></div>' +
            '<div class="ledger-side"><span class="ledger-amount ' + (t.type === 'income' ? 'amount--in' : 'amount--out') + '">' +
            (t.type === 'income' ? '+' : '−') + esc(money(t.amount)) + '</span>' +
            '<div class="ledger-actions">' +
            '<button class="icon-btn" type="button" data-testid="btn-edit-txn" data-edit-txn="' + esc(t.id) + '" aria-label="Edit ' + esc(t.note || cat.name) + '">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></button>' +
            '<button class="icon-btn icon-btn--danger" type="button" data-testid="btn-delete-txn" data-delete-txn="' + esc(t.id) + '" aria-label="Delete ' + esc(t.note || cat.name) + '">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9 7V4.5h6V7M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>' +
            '</div></div></div>';
        }).join('') + '</div></div>';
    }).join('');
  }

  /* ---- budgets ---- */

  function renderBudgetSummary(node) {
    var month = state.settings.month;
    var budgets = monthBudgetMap(month);
    var ids = Object.keys(budgets);
    var spend = spentByCategory(month);
    var planned = sum(ids, function (id) { return budgets[id]; });
    var used = sum(ids, function (id) { return Math.min(spend[id] || 0, budgets[id] || 0); });
    var t = totals(monthTransactions(month));
    var left = round2(planned - sum(ids, function (id) { return spend[id] || 0; }));
    node.innerHTML =
      '<div class="stats">' +
      '<div class="stat"><span class="stat-label">Planned</span><span class="stat-value num">' + esc(money(planned)) + '</span><span class="stat-meta">' + esc(ids.length + ' categories') + '</span></div>' +
      '<div class="stat"><span class="stat-label">Spent against plan</span><span class="stat-value num">' + esc(money(used)) + '</span><span class="stat-meta">of ' + esc(money(planned)) + ' planned</span></div>' +
      '<div class="stat ' + (left < 0 ? 'stat--neg' : 'stat--pos') + '"><span class="stat-label">' + (left < 0 ? 'Over plan' : 'Left in plan') + '</span><span class="stat-value num">' + esc(money(Math.abs(left))) + '</span><span class="stat-meta">' + esc(monthLabel(month)) + '</span></div>' +
      '<div class="stat"><span class="stat-label">Income this month</span><span class="stat-value num amount--in">' + esc(money(t.income)) + '</span><span class="stat-meta">for reference</span></div>' +
      '</div>';
  }

  function renderBudgetList(node) {
    var month = state.settings.month;
    var budgets = monthBudgetMap(month);
    var spend = spentByCategory(month);
    var cats = state.categories.filter(function (c) { return c.kind === 'expense'; });
    var rows = cats.map(function (c) {
      var budget = budgets[c.id] || 0;
      var spent = spend[c.id] || 0;
      return '<div class="budget-row" data-testid="budget-row" data-category="' + esc(c.id) + '">' +
        '<div class="budget-main">' +
        '<span class="ledger-title"><i class="swatch" style="background:' + esc(c.color) + '"></i> ' + esc(c.name) + '</span>' +
        '<span class="ledger-meta">' + esc(spent > 0 ? money(spent) + ' spent this month' : 'Nothing spent this month') + '</span>' +
        '</div>' +
        '<div class="budget-figures">' +
        '<label class="field"><span class="field-label">Monthly budget</span>' +
        '<input class="input budget-input" type="number" inputmode="decimal" min="0" step="1" value="' + (budget ? String(budget) : '') + '" placeholder="—" data-testid="budget-input" data-budget-input="' + esc(c.id) + '" aria-label="Monthly budget for ' + esc(c.name) + '" /></label>' +
        '</div>' +
        (budget > 0 ? '<div class="budget-meter">' + meter({ name: c.name, spent: spent, budget: budget }) + '</div>' : '') +
        '</div>';
    });
    node.innerHTML = '<div class="budget-list">' + rows.join('') + '</div>' +
      '<div class="budget-add">' +
      '<label class="field"><span class="field-label">Add a budget</span>' +
      '<select class="input" data-testid="budget-add-category" aria-label="Category to budget">' +
      cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (budgets[c.id] ? '' : '') + '>' + esc(c.name) + '</option>'; }).join('') +
      '</select></label>' +
      '<label class="field"><span class="field-label">Amount</span>' +
      '<input class="input" type="number" min="0" step="1" inputmode="decimal" placeholder="0" data-testid="budget-add-amount" aria-label="Budget amount" /></label>' +
      '<button class="btn btn-primary" type="button" data-testid="budget-add" data-action="budget-add">Add budget</button>' +
      '</div>' +
      '<p class="section-note">Budgets are per month. Changing the month in the top bar gives you a fresh plan and keeps the old one.</p>';
  }

  /* ---- goals ---- */

  function renderGoals(node) {
    var list = state.goals;
    var totalSaved = sum(list, function (g) { return g.saved; });
    var totalTarget = sum(list, function (g) { return g.target; });
    var head = '<div class="card"><div class="spread"><div><p class="eyebrow">Put aside so far</p>' +
      '<p class="stat-value num" style="font-family:var(--font-display);font-size:var(--step-3)">' + esc(money(totalSaved)) + '</p>' +
      '<p class="card-sub">of ' + esc(money(totalTarget)) + ' across ' + list.length + ' goal' + (list.length === 1 ? '' : 's') + '</p></div>' +
      '<button class="btn btn-primary" type="button" data-action="new-goal">New goal</button></div></div>';
    if (!list.length) {
      node.innerHTML = head + emptyState({
        title: 'No goals yet',
        hint: 'A holiday, a new boiler, a rainy day. Give it a name and a target, then move money into it as you go.',
        actions: '<button class="btn btn-primary btn-sm" type="button" data-action="new-goal">Create a goal</button>'
      });
      return;
    }
    node.innerHTML = head + '<div class="goal-list">' + list.map(function (g) {
      var pct = g.target > 0 ? clamp(g.saved / g.target, 0, 1) : 0;
      var done = g.target > 0 && g.saved >= g.target;
      return '<div class="goal" data-goal="' + esc(g.id) + '">' +
        '<div class="goal-top"><span class="goal-name">' + esc(g.name) + '</span>' +
        '<span class="badge ' + (done ? 'badge--good' : 'badge--quiet') + '">' + (done ? 'Reached' : Math.round(pct * 100) + '%') + '</span></div>' +
        '<div class="progress"><span class="progress-fill" data-state="' + (done ? 'ok' : 'ok') + '" style="width:' + (pct * 100).toFixed(1) + '%"></span></div>' +
        '<div class="spread"><span class="goal-figures num">' + esc(money(g.saved)) + ' of ' + esc(money(g.target)) + (g.deadline ? ' · by ' + esc(formatDay(g.deadline)) : '') + '</span>' +
        '<span class="cluster">' +
        '<button class="btn btn-ghost btn-sm" type="button" data-goal-add="' + esc(g.id) + '">Put money in</button>' +
        '<button class="btn btn-quiet btn-sm" type="button" data-goal-del="' + esc(g.id) + '">Remove</button></span></div>' +
        '</div>';
    }).join('') + '</div>';
  }

  /* ---- bills ---- */

  function renderBills(node) {
    var month = state.settings.month;
    var list = state.bills;
    var due = sum(list.filter(function (b) { return b.active; }), function (b) { return b.amount; });
    var head = '<div class="stats">' +
      '<div class="stat"><span class="stat-label">Regular bills</span><span class="stat-value num">' + esc(money(due)) + '</span><span class="stat-meta">per month, active ones</span></div>' +
      '<div class="stat"><span class="stat-label">Due month</span><span class="stat-value" style="font-size:var(--step-1);font-family:var(--font-display)">' + esc(monthLabel(month)) + '</span><span class="stat-meta">' + esc(list.filter(function (b) { return b.lastPaid === month; }).length) + ' marked paid</span></div>' +
      '</div>';
    var addBtn = '<div class="cluster" style="justify-content:flex-end"><button class="btn btn-primary" type="button" data-action="new-bill">Add a bill</button></div>';
    if (!list.length) {
      node.innerHTML = head + addBtn + emptyState({
        title: 'No regular bills yet',
        hint: 'Rent, power, the phone. Add them once and Ruled will keep them in view each month.',
        actions: '<button class="btn btn-primary btn-sm" type="button" data-action="new-bill">Add the first bill</button>'
      });
      return;
    }
    node.innerHTML = head + addBtn + '<div class="card card--flush"><div class="ledger">' + list.map(function (b) {
      var cat = categoryById(b.categoryId);
      var paid = b.lastPaid === month;
      return '<div class="ledger-row" data-bill="' + esc(b.id) + '">' +
        '<div class="ledger-main"><span class="ledger-title">' + esc(b.name) + '</span>' +
        '<span class="ledger-meta"><i class="swatch" style="background:' + esc(cat.color) + '"></i><span>' + esc(cat.name) + '</span>' +
        '<span class="dot-sep">day ' + esc(b.dueDay) + '</span>' +
        (b.active ? '' : '<span class="dot-sep">paused</span>') + '</span></div>' +
        '<div class="ledger-side"><span class="ledger-amount num">' + esc(money(b.amount)) + '</span>' +
        (paid ? '<span class="badge badge--good">Paid</span>'
          : '<button class="btn btn-ghost btn-sm" type="button" data-bill-pay="' + esc(b.id) + '">Mark paid</button>') +
        '<button class="icon-btn icon-btn--danger" type="button" data-bill-del="' + esc(b.id) + '" aria-label="Remove ' + esc(b.name) + '">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9 7V4.5h6V7M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>' +
        '</div></div>';
    }).join('') + '</div></div>';
  }

  /* ---- data ---- */

  function renderData(node) {
    var count = state.transactions.length;
    var banner = hasSibling('sample-banner');
    var loadHook = bannerHas('btn-load-sample') ? '' : ' data-testid="btn-load-sample"';
    var clearHook = bannerHas('btn-clear-data') ? '' : ' data-testid="btn-clear-data"';
    node.innerHTML =
      '<div class="data-grid">' +
      '<section class="card"><h2 class="card-title">Take a copy</h2>' +
      '<p class="card-note">Everything lives in this browser. Export a JSON file before you clear the browser, change machine, or tidy up.</p>' +
      '<div class="cluster" style="margin-top:.9rem">' +
      '<button class="btn btn-primary" type="button" data-testid="btn-export" data-action="export">Export JSON</button>' +
      '<span class="pill">' + esc(count) + ' entries</span></div></section>' +
      '<section class="card"><h2 class="card-title">Bring a file back</h2>' +
      '<p class="card-note">Import a Ruled export. It replaces what is here, so export first if you are unsure.</p>' +
      '<div class="cluster" style="margin-top:.9rem">' +
      '<label class="btn btn-ghost" for="import-file-input">Choose a file<input id="import-file-input" data-testid="import-file" class="visually-hidden" type="file" accept="application/json,.json" /></label>' +
      '<span class="card-sub" data-import-status></span></div></section>' +
      '<section class="card"><h2 class="card-title">Sample household</h2>' +
      '<p class="card-note">A month or two of made-up entries for a two-adult, two-child household, so you can see the screens with something in them. Everything it adds is marked as sample data.</p>' +
      '<div class="cluster" style="margin-top:.9rem">' +
      '<button class="btn btn-ghost" type="button"' + loadHook + ' data-action="load-sample">Load sample data</button></div></section>' +
      '<section class="card"><h2 class="card-title">Start from empty</h2>' +
      '<p class="card-note">Clears entries, budgets, goals and bills from this browser. You can undo straight after, and an export is never touched.</p>' +
      '<div class="cluster" style="margin-top:.9rem">' +
      '<button class="btn btn-danger" type="button"' + clearHook + ' data-action="clear-data">Clear all data</button></div></section>' +
      '</div>' +
      '<section class="card"><h2 class="card-title">About Ruled</h2>' +
      '<p class="card-note">Ruled is a small household ledger that runs from static files in your browser. No account, no server, no tracking: the ledger is kept in this browser\u2019s local storage and never sent anywhere. Version ' + esc(VERSION) + '.</p>' +
      '<details class="about-details"><summary>If you are building against this page</summary>' +
      '<p class="card-note">The shell exposes <span class="code-ish">globalThis.RuledApp</span> with a hash router, an event bus and named mount points. Each view is a set of <span class="code-ish">data-mount</span> elements; a module registers a renderer with <span class="code-ish">RuledApp.register(name, { render })</span> and the built-in renderer steps aside. Mount points on this build:</p>' +
      '<p class="card-note code-ish" style="display:block;white-space:pre-wrap">' + esc(BUILTIN_MOUNT_LIST.join('  ·  ')) + '</p>' +
      '</details></section>';
  }

  var BUILTIN_MOUNT_LIST = [
    'ov-stats', 'ov-chart', 'ov-budgets', 'ov-recent',
    'txn-filters', 'txn-list', 'txn-budgets', 'budget-summary', 'budget-list',
    'goal-list', 'bill-list', 'data-panel', 'view-actions'
  ];

  var BUILTINS = {
    'ov-stats': renderStats,
    'ov-chart': renderTrendChart,
    'ov-categories': renderCategoryChart,
    'ov-budgets': renderOverviewBudgets,
    'ov-recent': renderRecent,
    'txn-filters': renderFilters,
    'txn-list': renderTxnList,
    'txn-budgets': renderOverviewBudgets,
    'budget-summary': renderBudgetSummary,
    'budget-list': renderBudgetList,
    'goal-list': renderGoals,
    'bill-list': renderBills,
    'data-panel': renderData
  };

  /* ------------------------------------------------------- module bridges */
  /* The other app/js modules were written on their own terms: goals, bills and
     the sample banner auto-mount into slots they scan for; budgets, charts and
     the overview expose mount(root, opts) / render(root, state, opts). This
     table is the whole adapter. Each entry names the module, the mount it fills
     and a selector its output must contain: if the module renders something that
     does not carry the app's own hooks, the built-in renderer quietly keeps the
     mount instead, so no screen is ever lost to a half-finished integration. */

  var SIBLINGS = [
    { mount: 'ov-stats', mod: function () { return globalThis.Overview; }, needs: '[data-testid=overview-income]' },
    { mount: 'ov-chart', mod: function () { return globalThis.Charts; }, needs: 'svg' },
    { mount: 'budget-list', mod: function () { return globalThis.BudgetsCore; }, needs: '[data-testid=budget-row], [data-testid=budget-add-category], input[type=number]' },
    { mount: 'goal-list', mod: function () { var A = globalThis.AHB; return A && A.Goals; }, needs: '[data-testid=goal-row], [data-testid=btn-add-goal], [name=goal-name]' },
    { mount: 'bill-list', mod: function () { var A = globalThis.AHB; return A && A.Bills; }, needs: '[data-testid=bill-row], [data-testid=btn-add-bill], [name=bill-name]' },
    { mount: 'sample-banner', mod: function () { var A = globalThis.AHB; return A && A.SampleData; }, needs: '' },
    { mount: 'category-manager', mod: function () { var L = globalThis.Ledger; return L && (L.cats || (L.categories && L.categories.ui)); }, needs: '[data-testid=btn-add-category]' }
  ];

  var SLOT_ATTRS = { 'goal-list': 'data-goals-root', 'bill-list': 'data-bills-root', 'sample-banner': 'data-sample-banner' };
  var SLOT_CLASS = { 'goal-list': 'ahb-goals-slot', 'bill-list': 'ahb-bills-slot', 'sample-banner': 'ahb-sample-slot' };

  function siblingModule(name) {
    for (var i = 0; i < SIBLINGS.length; i += 1) {
      if (SIBLINGS[i].mount !== name) continue;
      var mod = null;
      try { mod = SIBLINGS[i].mod(); } catch (err) { mod = null; }
      if (mod && (typeof mod.mount === 'function' || typeof mod.render === 'function')) return mod;
      return null;
    }
    return null;
  }

  function siblingSpec(name) { return siblingModule(name) ? SIBLINGS.filter(function (s) { return s.mount === name; })[0] : null; }

  function hasSibling(name) { return !!siblingModule(name); }

  function bannerHas(testid) {
    return !!(document.querySelector('.sample-slot [data-testid="' + testid + '"]'));
  }

  function mountOptions() { return { month: state.settings.month, currency: currency() }; }

  function decorateSlot(node) {
    var name = node.getAttribute('data-mount');
    if (SLOT_ATTRS[name] && !node.hasAttribute(SLOT_ATTRS[name])) node.setAttribute(SLOT_ATTRS[name], '');
    if (SLOT_CLASS[name] && node.classList && !node.classList.contains(SLOT_CLASS[name])) node.classList.add(SLOT_CLASS[name]);
  }

  var adopting = false;

  function adoptExternal(next) {
    if (adopting || !next || typeof next !== 'object') return;
    adopting = true;
    try {
      state = normalize(next);
      if (next.meta && next.meta.sample) state.settings.sample = true;
      persist();
      updateChrome();
      emit('state:change', { reason: 'external' });
      refreshAll();
    } finally {
      adopting = false;
    }
  }

  function bridgeDoc() {
    var meta = Object.assign({ sample: !!(state.settings && state.settings.sample) }, state.meta || {});
    return Object.assign({}, state, { meta: meta, sample: !!(state.settings && state.settings.sample) });
  }

  function installSiblingBridges() {
    var A = globalThis.AHB;
    if (A && !A.store) {
      A.store = {
        getState: bridgeDoc,
        readState: bridgeDoc,
        setState: function (next) { adoptExternal(next); return state; },
        replaceState: function (next) { adoptExternal(next); return state; },
        addTransaction: function (txn) {
          if (txn && txn.date) writeTransaction(normalize({ transactions: [txn] }).transactions[0]);
          return state;
        },
        clear: function () { clearData(); },
        notify: function () { emit('state:change', { reason: 'bridge' }); refreshAll(); },
        subscribe: function (fn) { return bus.on('state:change', fn); }
      };
    }
    // budgets.js, charts.js and overview.js look for a global store by name.
    if (!globalThis.store || typeof globalThis.store.getState !== 'function') {
      try {
        globalThis.store = {
          state: state,
          getState: bridgeDoc,
          readState: bridgeDoc,
          subscribe: function (fn) { return bus.on('state:change', fn); }
        };
      } catch (err) { report(err, 'store shim'); }
    }
  }

  function fireMountHint() {
    try {
      if (typeof globalThis.CustomEvent === 'function') document.dispatchEvent(new globalThis.CustomEvent('ahb:mount'));
    } catch (err) { /* older browsers simply skip the hint */ }
  }

  /* -------------------------------------------------------------- rendering */

  var viewMounted = false;
  var currentRoute = 'overview';
  var main = null;
  var tpl = null;

  var ctx = {
    bus: bus,
    get state() { return state; },
    util: {
      money: money, moneyShort: moneyShort, monthLabel: monthLabel, monthShort: monthShort,
      todayISO: todayISO, monthOf: monthOf, addMonths: addMonths, formatDay: formatDay,
      uid: uid, esc: esc, clamp: clamp, round2: round2, sum: sum
    },
    route: function () { return currentRoute; },
    commit: commit,
    refresh: function (mount) { refresh(mount); },
    toast: toast,
    empty: emptyState,
    openTransactionForm: openTransactionForm,
    categoryById: categoryById,
    monthBudgetMap: monthBudgetMap,
    monthTransactions: monthTransactions,
    spentByCategory: spentByCategory,
    totals: totals
  };

  function renderMount(node) {
    var name = node.getAttribute('data-mount');
    var entry = registry[name];
    if (!entry) {
      var spec = siblingSpec(name);
      if (spec) {
        if (node.getAttribute('data-mod') === 'sibling') return;
        if (mountSibling(node, spec)) { node.setAttribute('data-mod', 'sibling'); return; }
      }
    }
    var fn = entry && entry.render;
    if (!fn) fn = BUILTINS[name];
    if (!fn) {
      node.innerHTML = '<p class="section-note">Nothing claims the <span class="code-ish">' + esc(name) + '</span> mount yet.</p>';
      return;
    }
    try {
      fn(node, state, ctx);
    } catch (err) {
      report(err, 'render ' + name);
      node.innerHTML = '<p class="form-error">This part could not be drawn. Reload the page, or export your data from the Data tab and start again.</p>';
    }
  }

  function mountSibling(node, spec) {
    var mod = siblingModule(spec.mount);
    if (!mod) return false;
    node.innerHTML = '';
    try {
      if (typeof mod.mount === 'function') mod.mount(node, mountOptions());
      else mod.render(node, state, mountOptions());
    } catch (err) {
      report(err, 'module ' + spec.mount);
      node.innerHTML = '';
      return false;
    }
    if (spec.needs && !node.querySelector(spec.needs)) { node.innerHTML = ''; return false; }
    return true;
  }

  function refresh(mount) {
    if (!viewMounted || !main) return;
    if (mount) {
      var one = main.querySelector('[data-mount="' + mount + '"]');
      if (one) renderMount(one);
      return;
    }
    $$('[data-mount]', main).forEach(renderMount);
  }

  function refreshAll() {
    if (!viewMounted || !main) return;
    $$('[data-mount]', main).forEach(function (node) {
      if (node.getAttribute('data-mod') === 'sibling') return;
      // A field being typed into keeps its focus and caret; a button that was
      // just pressed must not freeze the list around it (see deleteTransaction,
      // which repaints its own list afterwards).
      if (node.contains(document.activeElement)) return;
      renderMount(node);
    });
  }

  function resolveMount(name, def) {
    var node = $('[data-mount="' + name + '"]', main);
    if (node) return node;
    // A module may register a mount this view does not declare. Give it a home
    // at the end of the view it names, or infer the view from its prefix.
    var view = (def && def.view) || inferView(name);
    if (!view) return null;
    var host = $('.view-body');
    if (!host) return null;
    var created = document.createElement('div');
    created.setAttribute('data-mount', name);
    host.appendChild(created);
    return created;
  }

  function inferView(name) {
    var prefix = String(name).split('-')[0];
    if (prefix === 'ov') return 'overview';
    if (prefix === 'txn') return 'transactions';
    if (prefix === 'budget') return 'budgets';
    if (prefix === 'goal') return 'goals';
    if (prefix === 'bill') return 'bills';
    return null;
  }

  function renderView(opts) {
    var o = opts || {};
    var id = parseHash();
    var def = routeDef(id);
    main.innerHTML = '';

    var section = document.createElement('section');
    section.className = 'view';
    section.setAttribute('data-view', def.id);
    section.setAttribute('data-testid', 'view-' + def.id);
    section.setAttribute('aria-labelledby', 'view-title');
    section.innerHTML =
      '<header class="view-head"><div>' +
      '<p class="view-kicker" id="view-kicker">' + esc(def.kicker) + '</p>' +
      '<h1 class="view-title" id="view-title" tabindex="-1">' + esc(def.title) + '</h1>' +
      '</div><div class="view-actions" data-mount="view-actions"></div></header>' +
      '<div class="view-body">' + (VIEW_BODIES[def.id] || '') + '</div>';
    main.appendChild(section);
    viewMounted = true;

    // Any module mount that this view does not declare still gets rendered.
    Object.keys(registry).forEach(function (name) {
      var entry = registry[name];
      if ((entry.view || inferView(name)) === def.id) resolveMount(name, entry);
    });

    $$('[data-mount]', section).forEach(decorateSlot);
    $$('[data-mount]', section).forEach(function (node) {
      var name = node.getAttribute('data-mount');
      if (name === 'view-actions') return;
      renderMount(node);
    });
    fireMountHint();
    renderViewActions($('[data-mount="view-actions"]', section));
    updateChrome();
    emit('route:change', { route: def.id, previous: o.previous || null });
    if (o.focus) {
      var h = $('#view-title', section);
      if (h) h.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }

  function renderViewActions(node) {
    if (!node) return;
    var entry = registry['view-actions'];
    if (entry && typeof entry.render === 'function') { try { entry.render(node, state, ctx); return; } catch (err) { report(err, 'view-actions'); } }
    var actions = [];
    if (currentRoute === 'overview') {
      actions.push('<span class="card-sub">' + esc(monthLabel(state.settings.month)) + '</span>');
    } else if (currentRoute === 'transactions') {
      actions.push('<button class="btn btn-ghost btn-sm" type="button" data-action="export">Export</button>');
    } else if (currentRoute === 'budgets') {
      actions.push('<button class="btn btn-ghost btn-sm" type="button" data-action="copy-budgets">Copy last month</button>');
    } else if (currentRoute === 'goals') {
      actions.push('<button class="btn btn-ghost btn-sm" type="button" data-action="new-goal">New goal</button>');
    } else if (currentRoute === 'bills') {
      actions.push('<button class="btn btn-ghost btn-sm" type="button" data-action="new-bill">Add bill</button>');
    } else if (currentRoute === 'data') {
      actions.push('<span class="pill">Stored on this device</span>');
    }
    node.innerHTML = actions.join('');
  }

  function go(id, opts) {
    var next = routeIds().indexOf(id) >= 0 ? id : 'overview';
    var hash = '#/' + next;
    if (location.hash === hash) { renderView({ focus: true }); return; }
    if (opts && opts.replace) location.replace(hash);
    else location.hash = hash;
  }

  function updateChrome() {
    var month = state.settings.month;
    var label = $('#month-label');
    if (label) label.textContent = monthLabel(month);
    var reset = $('[data-month-reset]');
    if (reset) reset.hidden = month === currentMonth();
    var badge = $('[data-testid="sample-badge"]');
    if (badge) badge.hidden = !((state.settings && state.settings.sample) || (state.meta && state.meta.sample));
    $$('.nav-link').forEach(function (a) {
      if (a.getAttribute('data-route') === currentRoute) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    document.title = routeDef(currentRoute).title + ' · Ruled';
  }

  function setMonth(ym) {
    if (!/^\d{4}-\d{2}$/.test(String(ym))) return;
    state.settings.month = ym;
    persist();
    try {
      if (globalThis.BudgetsCore && typeof globalThis.BudgetsCore.setMonth === 'function') globalThis.BudgetsCore.setMonth(ym);
      if (typeof globalThis.CustomEvent === 'function') window.dispatchEvent(new globalThis.CustomEvent('budget:month', { detail: { month: ym } }));
    } catch (err) { /* the month is still ours; other modules just miss the hint */ }
    emit('month:change', { month: ym });
    emit('state:change', { reason: 'month' });
    updateChrome();
    refreshAll();
  }

  /* ------------------------------------------------------------------ toasts */

  var toastRegion = null;

  function toast(message, tone) {
    if (!message) return;
    if (!toastRegion) toastRegion = $('#toast-region');
    if (!toastRegion) return;
    var node = document.createElement('div');
    node.className = 'toast' + (tone === 'warn' ? ' toast--warn' : '');
    node.setAttribute('role', 'status');
    var text = document.createElement('span');
    text.textContent = message;
    node.appendChild(text);
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Dismiss';
    close.addEventListener('click', function () { node.remove(); });
    node.appendChild(close);
    toastRegion.appendChild(node);
    var ttl = tone === 'warn' ? 7000 : 4200;
    setTimeout(function () { node.remove(); }, ttl);
  }

  function report(err, where) {
    if (globalThis.console && console.error) console.error('[Ruled] ' + (where || 'error'), err);
  }

  /* ------------------------------------------------------------- the dialog */

  var dialog = null;
  var form = null;
  var lastFocused = null;

  /* A retired category leaves the picker for new entries but stays selectable
     while it is the one an existing entry already carries. */
  function categoryOptions(kind, selected) {
    return state.categories.filter(function (c) {
      return c.kind === kind && (!c.archived || c.id === selected);
    }).map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === selected ? ' selected' : '') + '>' +
        esc(c.name) + (c.archived ? ' (archived)' : '') + '</option>';
    }).join('');
  }

  function syncCategoryOptions(selectedId) {
    if (!form) return;
    var type = form.elements.type.value === 'income' ? 'income' : 'expense';
    var selected = selectedId != null ? selectedId : form.elements.category.value;
    var opts = categoryOptions(type, selected);
    form.elements.category.innerHTML = opts || '<option value="cat-other">Other</option>';
    if (selected) { form.elements.category.value = selected; }
  }

  function openTransactionForm(txn) {
    if (!dialog || !form) return;
    lastFocused = document.activeElement;
    var isEdit = txn && txn.id;
    var title = $('#txn-dialog-title');
    if (title) title.textContent = isEdit ? 'Edit entry' : 'New entry';
    form.reset();
    form.elements.id.value = isEdit ? txn.id : '';
    form.elements.type.value = isEdit ? (txn.type || 'expense') : 'expense';
    syncCategoryOptions(isEdit ? (txn.categoryId || 'cat-other') : null);
    if (isEdit) form.elements.category.value = txn.categoryId || 'cat-other';
    form.elements.amount.value = isEdit ? String(txn.amount) : '';
    form.elements.date.value = isEdit ? txn.date : todayISO();
    form.elements.note.value = isEdit ? (txn.note || '') : '';
    var err = $('[data-form-error]', form);
    if (err) { err.hidden = true; err.textContent = ''; }
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    var amount = form.elements.amount;
    if (amount) setTimeout(function () { amount.focus(); }, 30);
  }

  function closeDialog() {
    if (!dialog) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    if (lastFocused && lastFocused.focus) lastFocused.focus();
  }

  function submitTransaction(ev) {
    if (ev) ev.preventDefault();
    if (!form) return;
    var errNode = $('[data-form-error]', form);
    var draft = {
      id: form.elements.id.value || '',
      type: form.elements.type.value === 'income' ? 'income' : 'expense',
      amount: round2(Math.abs(Number(form.elements.amount.value) || 0)),
      categoryId: form.elements.category.value || 'cat-other',
      date: form.elements.date.value || todayISO(),
      note: String(form.elements.note.value || '').trim().slice(0, 80)
    };
    var problem = '';
    if (!(draft.amount > 0)) problem = 'Give the entry an amount above zero.';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) problem = 'Pick a date for the entry.';
    if (problem) {
      if (errNode) { errNode.hidden = false; errNode.textContent = problem; }
      return;
    }
    var handled = emit('txn:submit', { draft: draft, isEdit: !!draft.id });
    if (!handled) writeTransaction(draft);
    // Repaint before focus returns to the row that was being edited: refreshAll()
    // leaves a mount alone while it holds the focused element, and that would
    // hide the very entry the person just saved.
    refreshAll();
    closeDialog();
    toast(draft.id ? 'Entry updated.' : (draft.type === 'income' ? 'Money in, logged.' : 'Money out, logged.'));
    refreshAll();
  }

  function writeTransaction(draft) {
    var month = state.settings.month;
    commit(function (s) {
      if (draft.id) {
        for (var i = 0; i < s.transactions.length; i += 1) {
          if (s.transactions[i].id === draft.id) {
            s.transactions[i] = Object.assign({}, s.transactions[i], draft);
            return s;
          }
        }
      }
      s.transactions.push({
        id: draft.id || uid('txn'),
        type: draft.type, amount: draft.amount, categoryId: draft.categoryId,
        date: draft.date, note: draft.note
      });
      if (monthOf(draft.date) !== month && !draft.id) {
        // keep the visible month where the user is working; the entry still lands on its own date
      }
      return s;
    }, draft.id ? 'txn:update' : 'txn:add');
  }

  function deleteTransaction(id) {
    var removed = null;
    commit(function (s) {
      s.transactions = s.transactions.filter(function (t) {
        if (t.id === id) { removed = t; return false; }
        return true;
      });
      return s;
    }, 'txn:delete');
    if (!removed) return;
    // The pressed Delete button is inside the list, so refreshAll skips that
    // mount; repaint it here or the deleted row stays on screen.
    refresh('txn-list');
    toast('Entry deleted.', 'warn');
    var region = $('#toast-region');
    if (region) {
      var last = region.lastElementChild;
      if (last) {
        var undo = document.createElement('button');
        undo.type = 'button';
        undo.textContent = 'Undo';
        undo.addEventListener('click', function () {
          commit(function (s) { s.transactions.push(removed); return s; }, 'txn:undo');
          last.remove();
          toast('Entry put back.');
        });
        last.insertBefore(undo, last.lastElementChild);
      }
    }
  }

  /* ---------------------------------------------------------------- actions */

  function downloadJSON() {
    var payload = JSON.stringify(state, null, 2);
    var blob = new Blob([payload], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'ruled-ledger-' + todayISO() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast('Exported ' + state.transactions.length + ' entries.');
  }

  function importFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result || ''));
        var next = normalize(parsed.state && parsed.state.transactions ? parsed.state : parsed);
        if (!next.transactions.length && !next.goals.length && !next.bills.length) {
          toast('That file had no entries in it.', 'warn');
          return;
        }
        state = next;
        persist();
        emit('data:import', { state: state });
        emit('state:change', { reason: 'import' });
        updateChrome();
        refreshAll();
        toast('Imported ' + state.transactions.length + ' entries.');
      } catch (err) {
        toast('That file was not a Ruled export.', 'warn');
      }
    };
    reader.onerror = function () { toast('The file could not be read.', 'warn'); };
    reader.readAsText(file);
  }

  function clearData() {
    var snapshot = JSON.parse(JSON.stringify(state));
    commit(function (s) {
      s.transactions = [];
      s.budgets = {};
      s.goals = [];
      s.bills = [];
      s.settings.sample = false;
      return s;
    }, 'data:clear');
    emit('data:clear', {});
    updateChrome();
    toast('Ledger cleared. Everything else about Ruled is still here.', 'warn');
    var region = $('#toast-region');
    if (region && region.lastElementChild) {
      var last = region.lastElementChild;
      var undo = document.createElement('button');
      undo.type = 'button';
      undo.textContent = 'Undo';
      undo.addEventListener('click', function () {
        state = normalize(snapshot);
        persist();
        emit('state:change', { reason: 'undo-clear' });
        updateChrome();
        refreshAll();
        last.remove();
        toast('Your ledger is back.');
      });
      last.insertBefore(undo, last.lastElementChild);
    }
  }

  /* The sample household lives in sample-data.js as AHB.SampleData. It writes
     through the bridge this shell installs, so read the result back through the
     same bridge and label it. Only when that module is absent does the small
     built-in demo below stand in. */
  function sampleFromModule() {
    var A = globalThis.AHB;
    if (!A || !A.SampleData || typeof A.SampleData.load !== 'function') return false;
    try {
      A.SampleData.load({});
      var next = A.core && typeof A.core.readState === 'function' ? A.core.readState() : null;
      if (!next || !Array.isArray(next.transactions) || !next.transactions.length) return false;
      state = normalize(next);
      state.settings.sample = true;
      persist();
      return true;
    } catch (err) { report(err, 'sample load'); return false; }
  }

  function loadSample() {
    if (sampleFromModule()) {
      emit('state:change', { reason: 'sample' });
      updateChrome();
      refreshAll();
      toast('Sample household loaded and labelled.');
      return;
    }
    var demo = demoState();
    state = normalize(demo);
    persist();
    emit('state:change', { reason: 'sample' });
    updateChrome();
    refreshAll();
    toast('Sample household loaded and labelled.');
  }

  /* A last-resort demo used only when no sample module is present. */
  function demoState() {
    var base = blankState();
    var cur = currentMonth();
    var prev = addMonths(cur, -1);
    function d(ym, day) { return ym + '-' + pad2(day); }
    base.settings.sample = true;
    base.settings.month = cur;
    base.transactions = [
      { id: 't1', type: 'income', amount: 3120, categoryId: 'cat-income', date: d(cur, 1), note: 'Salary, first half' },
      { id: 't2', type: 'income', amount: 3480, categoryId: 'cat-income', date: d(cur, 15), note: 'Salary, second half' },
      { id: 't3', type: 'expense', amount: 1150, categoryId: 'cat-housing', date: d(cur, 2), note: 'Rent' },
      { id: 't4', type: 'expense', amount: 186.4, categoryId: 'cat-groceries', date: d(cur, 3), note: 'Weekly shop' },
      { id: 't5', type: 'expense', amount: 92.15, categoryId: 'cat-groceries', date: d(cur, 10), note: 'Market and corner shop' },
      { id: 't6', type: 'expense', amount: 74, categoryId: 'cat-utilities', date: d(cur, 4), note: 'Power' },
      { id: 't7', type: 'expense', amount: 42.5, categoryId: 'cat-transport', date: d(cur, 6), note: 'Bus pass top-up' },
      { id: 't8', type: 'expense', amount: 128, categoryId: 'cat-kids', date: d(cur, 8), note: 'School shoes' },
      { id: 't9', type: 'expense', amount: 64.8, categoryId: 'cat-fun', date: d(cur, 12), note: 'Friday takeaway' },
      { id: 't10', type: 'expense', amount: 31.2, categoryId: 'cat-household', date: d(cur, 13), note: 'Light bulbs and soap' },
      { id: 't11', type: 'income', amount: 3100, categoryId: 'cat-income', date: d(prev, 1), note: 'Salary, first half' },
      { id: 't12', type: 'income', amount: 3420, categoryId: 'cat-income', date: d(prev, 15), note: 'Salary, second half' },
      { id: 't13', type: 'expense', amount: 1150, categoryId: 'cat-housing', date: d(prev, 2), note: 'Rent' },
      { id: 't14', type: 'expense', amount: 402.9, categoryId: 'cat-groceries', date: d(prev, 9), note: 'Groceries, month' },
      { id: 't15', type: 'expense', amount: 118.6, categoryId: 'cat-utilities', date: d(prev, 11), note: 'Power and water' },
      { id: 't16', type: 'expense', amount: 210, categoryId: 'cat-fun', date: d(prev, 20), note: 'Birthday dinner' }
    ];
    base.budgets = {};
    base.budgets[cur] = { 'cat-housing': 1150, 'cat-groceries': 480, 'cat-transport': 120, 'cat-utilities': 160, 'cat-kids': 150, 'cat-fun': 140, 'cat-household': 90 };
    base.goals = [
      { id: 'g1', name: 'Emergency fund', target: 5000, saved: 2150, deadline: '' },
      { id: 'g2', name: 'Holiday, next summer', target: 1800, saved: 640, deadline: '' }
    ];
    base.bills = [
      { id: 'b1', name: 'Rent', amount: 1150, categoryId: 'cat-housing', dueDay: 2, active: true, lastPaid: cur },
      { id: 'b2', name: 'Power', amount: 74, categoryId: 'cat-utilities', dueDay: 4, active: true, lastPaid: cur },
      { id: 'b3', name: 'Phone', amount: 28, categoryId: 'cat-utilities', dueDay: 18, active: true, lastPaid: '' }
    ];
    return base;
  }

  /* ------------------------------------------------------------- delegation */

  function findAction(node) {
    while (node && node !== document) {
      if (node.getAttribute && node.getAttribute('data-action')) return node;
      node = node.parentNode;
    }
    return null;
  }

  function onClick(ev) {
    var target = ev.target;
    if (!target || !target.closest) return;

    var monthBtn = target.closest('[data-month-step]');
    if (monthBtn) {
      setMonth(addMonths(state.settings.month, Number(monthBtn.getAttribute('data-month-step')) || 0));
      return;
    }
    if (target.closest('[data-month-reset]')) { setMonth(currentMonth()); return; }
    if (target.closest('[data-dialog-close]')) { closeDialog(); return; }

    var edit = target.closest('[data-edit-txn]');
    if (edit) {
      var id = edit.getAttribute('data-edit-txn');
      var txn = state.transactions.filter(function (t) { return t.id === id; })[0];
      if (txn) openTransactionForm(txn);
      return;
    }
    var del = target.closest('[data-delete-txn]');
    if (del) { deleteTransaction(del.getAttribute('data-delete-txn')); return; }

    var pay = target.closest('[data-bill-pay]');
    if (pay) { markBillPaid(pay.getAttribute('data-bill-pay')); return; }
    var bdel = target.closest('[data-bill-del]');
    if (bdel) {
      commit(function (s) {
        s.bills = s.bills.filter(function (b) { return b.id !== bdel.getAttribute('data-bill-del'); });
        return s;
      }, 'bill:delete');
      toast('Bill removed.');
      return;
    }
    var goalAdd = target.closest('[data-goal-add]');
    if (goalAdd) { contributeGoal(goalAdd.getAttribute('data-goal-add')); return; }
    var goalDel = target.closest('[data-goal-del]');
    if (goalDel) {
      commit(function (s) {
        s.goals = s.goals.filter(function (g) { return g.id !== goalDel.getAttribute('data-goal-del'); });
        return s;
      }, 'goal:delete');
      toast('Goal removed.');
      return;
    }

    var actionNode = findAction(target);
    if (!actionNode) return;
    var action = actionNode.getAttribute('data-action');
    if (action === 'add-transaction') { openTransactionForm(null); return; }
    if (action === 'export') { downloadJSON(); return; }
    if (action === 'clear-data') { clearData(); return; }
    if (action === 'load-sample') { loadSample(); return; }
    if (action === 'clear-filters') {
      filters = { q: '', type: 'all', category: 'all', from: '', to: '' };
      refreshAll();
      // The button that was just pressed lives in the filters mount, so
      // refreshAll leaves that mount alone; repaint it and the list by hand.
      refresh('txn-filters');
      refresh('txn-list');
      return;
    }
    if (action === 'copy-budgets') {
      var prevMonth = addMonths(state.settings.month, -1);
      var src = monthBudgetMap(prevMonth);
      var keys = Object.keys(src);
      if (!keys.length) { toast('Last month had no budgets to copy.', 'warn'); return; }
      commit(function (s) {
        s.budgets = s.budgets || {};
        s.budgets[s.settings.month] = Object.assign({}, src);
        return s;
      }, 'budgets:copy');
      toast('Copied ' + keys.length + ' budgets from ' + monthLabel(prevMonth) + '.');
      return;
    }
    if (action === 'budget-add') {
      var host = actionNode.closest ? actionNode.closest('.budget-add') : null;
      if (!host) return;
      var sel = host.querySelector('[data-testid="budget-add-category"]');
      var amt = host.querySelector('[data-testid="budget-add-amount"]');
      var catId = sel && sel.value;
      var value = round2(Math.abs(Number(amt && amt.value) || 0));
      if (!catId || !(value > 0)) { toast('Pick a category and an amount above zero.', 'warn'); return; }
      var month = state.settings.month;
      commit(function (s) {
        s.budgets = s.budgets && !Array.isArray(s.budgets) ? s.budgets : {};
        var monthMap = Object.assign({}, s.budgets[month] || {});
        monthMap[catId] = value;
        s.budgets[month] = monthMap;
        return s;
      }, 'budget:add');
      toast(money(value) + ' a month for ' + categoryById(catId).name + '.');
      return;
    }
    if (action === 'new-goal') { promptNewGoal(); return; }
    if (action === 'new-bill') { promptNewBill(); return; }
  }

  function markBillPaid(id) {
    var bill = state.bills.filter(function (b) { return b.id === id; })[0];
    if (!bill) return;
    var month = state.settings.month;
    commit(function (s) {
      s.transactions.push({
        id: uid('txn'), type: 'expense', amount: bill.amount,
        categoryId: bill.categoryId, date: month + '-' + pad2(clamp(bill.dueDay, 1, 28)),
        note: bill.name
      });
      s.bills = s.bills.map(function (b) { return b.id === id ? Object.assign({}, b, { lastPaid: month }) : b; });
      return s;
    }, 'bill:pay');
    toast(bill.name + ' logged as paid for ' + monthLabel(month) + '.');
  }

  function contributeGoal(id) {
    var goal = state.goals.filter(function (g) { return g.id === id; })[0];
    if (!goal) return;
    var raw = globalThis.prompt ? globalThis.prompt('How much are you putting into "' + goal.name + '"?', '50') : null;
    if (raw == null) return;
    var amount = round2(Math.abs(Number(raw)));
    if (!(amount > 0)) { toast('That was not an amount.', 'warn'); return; }
    commit(function (s) {
      s.goals = s.goals.map(function (g) {
        return g.id === id ? Object.assign({}, g, { saved: round2(g.saved + amount) }) : g;
      });
      return s;
    }, 'goal:contribute');
    toast(money(amount) + ' into ' + goal.name + '.');
  }

  function promptNewGoal() {
    var name = globalThis.prompt ? globalThis.prompt('What are you saving for?', '') : null;
    if (!name) return;
    var target = globalThis.prompt ? globalThis.prompt('Target amount', '500') : null;
    var amount = round2(Math.abs(Number(target)));
    if (!(amount > 0)) { toast('A goal needs a target above zero.', 'warn'); return; }
    commit(function (s) {
      s.goals.push({ id: uid('goal'), name: String(name).slice(0, 40), target: amount, saved: 0, deadline: '' });
      return s;
    }, 'goal:add');
    toast('Goal added.');
  }

  function promptNewBill() {
    var name = globalThis.prompt ? globalThis.prompt('Which bill is it?', '') : null;
    if (!name) return;
    var amountRaw = globalThis.prompt ? globalThis.prompt('Amount each month', '') : null;
    var amount = round2(Math.abs(Number(amountRaw)));
    if (!(amount > 0)) { toast('A bill needs an amount above zero.', 'warn'); return; }
    var dayRaw = globalThis.prompt ? globalThis.prompt('Day of the month it is due (1-31)', '1') : '1';
    commit(function (s) {
      s.bills.push({
        id: uid('bill'), name: String(name).slice(0, 40), amount: amount,
        categoryId: 'cat-utilities', dueDay: clamp(Math.round(Number(dayRaw) || 1), 1, 31),
        active: true, lastPaid: ''
      });
      return s;
    }, 'bill:add');
    toast('Bill added.');
  }

  function onInput(ev) {
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    if (t.hasAttribute('data-budget-input')) {
      var catId = t.getAttribute('data-budget-input');
      var month = state.settings.month;
      var value = round2(Math.abs(Number(t.value) || 0));
      commit(function (s) {
        s.budgets = s.budgets || {};
        if (Array.isArray(s.budgets)) { s.budgets = {}; }
        var monthMap = Object.assign({}, s.budgets[month] || {});
        if (value > 0) monthMap[catId] = value;
        else delete monthMap[catId];
        s.budgets[month] = monthMap;
        return s;
      }, 'budget:set');
      return;
    }
    if (t.name === 'q' && t.type === 'search') { filters.q = t.value; refresh('txn-list'); return; }
    if (t.name === 'from' || t.name === 'to') { filters[t.name] = t.value; refresh('txn-list'); return; }
  }

  function onChange(ev) {
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    // A control inside the entry dialog is not a ledger filter: changing the
    // kind there rebuilds its category options, and nothing else.
    if (form && t.form === form) {
      if (t.name === 'type') syncCategoryOptions();
      return;
    }
    if (t.name === 'type' || t.name === 'category') {
      filters[t.name] = t.value;
      refresh('txn-list');
      return;
    }
    if (t.hasAttribute('data-import-file') || (t.type === 'file' && t.getAttribute('data-testid') === 'import-file')) {
      importFile(t.files && t.files[0]);
      return;
    }
  }

  /* ------------------------------------------------------------------- boot */

  function discoverModules() {
    var candidates = Object.keys(globalThis).filter(function (key) {
      return /^Ruled[A-Z]/.test(key) && key !== 'RuledApp';
    });
    candidates.forEach(function (key) {
      var mod = globalThis[key];
      if (!mod || typeof mod !== 'object' || typeof mod.render !== 'function') return;
      var mounts = mod.mounts || mod.mount;
      if (!mounts) return;
      (Array.isArray(mounts) ? mounts : [mounts]).forEach(function (name) {
        if (typeof name === 'string' && !registry[name]) register(name, { render: mod.render, view: mod.view });
      });
    });
  }

  function boot() {
    main = $('#main');
    tpl = $('#tpl-view');
    form = $('#txn-form');
    dialog = $('#txn-dialog');
    toastRegion = $('#toast-region');
    state = loadState();
    currentRoute = parseHash();

    // First visit: an empty ledger shows the labelled sample household so every
    // screen has something real to read. Clearing it from the Data tab leaves an
    // empty ledger, and that empty ledger stays empty on the next visit.
    if (isFirstVisit() && isEmptyLedger()) {
      if (!sampleFromModule()) { state = normalize(demoState()); persist(); }
    }
    markVisited();

    if (form) {
      form.addEventListener('submit', submitTransaction);
      form.addEventListener('change', function (ev) {
        if (ev.target && ev.target.name === 'type') syncCategoryOptions();
      });
    }
    if (dialog) {
      dialog.addEventListener('cancel', function (ev) { ev.preventDefault(); closeDialog(); });
      dialog.addEventListener('click', function (ev) { if (ev.target === dialog) closeDialog(); });
    }

    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && dialog && dialog.open) { closeDialog(); }
    });

    window.addEventListener('hashchange', function () {
      var previous = currentRoute;
      currentRoute = parseHash();
      renderView({ previous: previous, focus: true });
    });

    if (storeBridge && typeof storeBridge.subscribe === 'function') {
      try {
        storeBridge.subscribe(function (next) {
          if (!next) return;
          state = normalize(next);
          updateChrome();
          refreshAll();
        });
      } catch (err) { report(err, 'store.subscribe'); }
    }

    $$('.nav-link').forEach(function (link) {
      var icon = link.querySelector('.nav-icon');
      if (icon && !icon.getAttribute('data-testid')) icon.setAttribute('data-testid', 'nav-' + link.getAttribute('data-route'));
    });

    installSiblingBridges();
    discoverModules();
    renderView({ focus: false });
    decorateSlot(document.querySelector('[data-mount="sample-banner"]') || document.createElement('div'));
    renderMount(document.querySelector('[data-mount="sample-banner"]') || document.createElement('div'));
    fireMountHint();

    var bootEl = $('#boot');
    if (bootEl) {
      bootEl.style.opacity = '0';
      bootEl.style.transition = 'opacity .18s ease';
      setTimeout(function () { bootEl.remove(); }, 190);
    }
    var app = $('#app');
    if (app) app.setAttribute('data-booted', 'true');
    if (!location.hash) {
      try { history.replaceState(null, '', '#/overview'); } catch (err) { /* file:// is fine */ }
    }
    emit('app:ready', { route: currentRoute, missing: missingModules.slice() });
  }

  /* ----------------------------------------------------------- public face */

  var RuledApp = {
    name: SHELL,
    version: VERSION,
    bus: bus,
    get state() { return state; },
    get mounts() { return $$('[data-mount]', main || document).map(function (n) { return n.getAttribute('data-mount'); }); },
    register: register,
    route: function () { return currentRoute; },
    go: go,
    commit: commit,
    refresh: refresh,
    setMonth: setMonth,
    setLoading: function (on) {
      var el = $('#view-loading');
      if (!el) return;
      el.hidden = !on;
      if (main) main.style.opacity = on ? '.35' : '';
    },
    openTransactionForm: openTransactionForm,
    closeTransactionForm: closeDialog,
    deleteTransaction: deleteTransaction,
    toast: toast,
    noteMissing: noteMissing,
    get missingModules() { return missingModules.slice(); },
    util: ctx.util,
    contract: {
      version: 1,
      mounts: BUILTIN_MOUNT_LIST,
      events: ['route:change', 'month:change', 'state:change', 'txn:submit', 'data:clear', 'data:import', 'app:ready']
    }
  };

  globalThis.RuledApp = RuledApp;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

/* app/js/budgets.js
 * Per-category monthly budget targets with spent / remaining / over-budget state.
 *
 * Public API
 *   Budgets.rows(state, month)        -> [{ id, label, color, budget, spent, remaining, pct, over, status }]
 *   Budgets.summary(state, month)     -> { planned, spent, remaining, over, overCount, tracked, overCategories }
 *   Budgets.setBudget(state, month, id, amount) -> writes the target into state.budgets
 *   Budgets.availableCategories(state, month)   -> expense categories with no target yet
 *   Budgets.render(root, state, opts) -> budget panel (editable)
 *   Budgets.mount(root, opts)         -> render + re-render on data change
 *   Budgets.getMonth() / Budgets.setMonth('YYYY-MM')  shared month selection
 *
 * opts: { month: 'YYYY-MM', currency: 'USD', readOnly: false }
 *
 * State contract read here:
 *   categories: [{ id, name, kind: 'income'|'expense', color }]
 *   transactions: [{ id, type: 'income'|'expense', amount, date: 'YYYY-MM-DD', categoryId }]
 *   budgets: { 'YYYY-MM': { [categoryId]: amount } } | { [categoryId]: amount }
 *            | [{ categoryId, amount, month? }]
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(typeof globalThis !== 'undefined' ? globalThis : {}); }
  else { root.Budgets = factory(root); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var PALETTE = ['#2f6f6a', '#c07f2c', '#6d5aa0', '#bf5748', '#3f78ab', '#7f8f36', '#b0608a', '#5a6b78'];
  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function r2(n) { return Math.round(n * 100) / 100; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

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
    if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return String(key || 'all months');
    var y = key.slice(0, 4), m = parseInt(key.slice(5, 7), 10);
    return MONTH_NAMES[(m - 1 + 12) % 12] + ' ' + y;
  }

  /* shared month selection, used by overview.js and charts.js too */
  var core = (typeof globalThis !== 'undefined') ? (globalThis.BudgetsCore = globalThis.BudgetsCore || {}) : {};

  function getMonth(opts) {
    if (opts && opts.month) return opts.month;
    if (core.month) return core.month;
    return currentMonth();
  }

  function setMonth(key) {
    if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return getMonth();
    core.month = key;
    emit('budget:month');
    emit('budget:change');
    return key;
  }

  function emit(name) {
    try {
      if (typeof window !== 'undefined' && window.dispatchEvent && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent(name, { detail: { month: core.month || null } }));
      }
    } catch (e) { /* ignore */ }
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

  function isExpenseCategory(c) {
    if (!c) return false;
    var k = c.kind || c.type;
    return k === undefined || k === null || k === '' || k === 'expense';
  }

  /* ------------------------------------------------------------ budget read */

  function budgetFor(state, month, catId) {
    var b = state && state.budgets;
    if (!b) return 0;
    if (Array.isArray(b)) {
      for (var i = 0; i < b.length; i++) {
        var e = b[i];
        if (!e) continue;
        var id = e.categoryId !== undefined ? e.categoryId : e.category;
        if (String(id) !== String(catId)) continue;
        if (e.month && e.month !== month) continue;
        return num(e.amount);
      }
      return 0;
    }
    if (typeof b !== 'object') return 0;
    if (b[month] && typeof b[month] === 'object') return num(b[month][catId]);
    if (Object.prototype.hasOwnProperty.call(b, catId)) return num(b[catId]);
    return 0;
  }

  function spentByCategory(state, month) {
    var out = {}, txs = (state && state.transactions) || [], i;
    for (i = 0; i < txs.length; i++) {
      var t = txs[i];
      if (!t || typeOf(t) !== 'expense') continue;
      if (month !== 'all' && monthOf(t) !== month) continue;
      var id = t.categoryId !== undefined && t.categoryId !== null ? String(t.categoryId) : '';
      out[id] = (out[id] || 0) + Math.abs(amountOf(t));
    }
    return out;
  }

  function categoriesOf(state) {
    var list = (state && state.categories) || [];
    return list.filter(function (c) { return c && c.id !== undefined && c.id !== null; });
  }

  function colorFor(list, id, idx) {
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === String(id)) {
        var col = list[i].color;
        if (typeof col === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(col)) return col;
        break;
      }
    }
    return PALETTE[idx % PALETTE.length];
  }

  function rows(state, month) {
    month = month || currentMonth();
    var cats = categoriesOf(state).filter(isExpenseCategory);
    var spent = spentByCategory(state, month);
    var out = [];
    cats.forEach(function (c, idx) {
      var id = String(c.id);
      var b = budgetFor(state, month, id);
      var sp = spent[id] || 0;
      out.push(buildRow(id, c.name, colorFor(cats, id, idx), b, sp));
    });
    var known = {};
    cats.forEach(function (c) { known[String(c.id)] = true; });
    Object.keys(spent).forEach(function (id) {
      if (known[id]) return;
      if (!(spent[id] > 0)) return;
      out.push(buildRow(id, id === '' ? 'Uncategorised' : id, '#8c99a6', budgetFor(state, month, id), spent[id]));
    });
    out.sort(function (a, b) {
      if (a.over !== b.over) return a.over ? -1 : 1;
      var at = a.budget > 0 ? 1 : 0, bt = b.budget > 0 ? 1 : 0;
      if (at !== bt) return bt - at;
      if (b.spent !== a.spent) return b.spent - a.spent;
      return String(a.label).localeCompare(String(b.label));
    });
    return out;
  }

  function buildRow(id, label, color, budget, spent) {
    var remaining = r2(budget - spent);
    var pct = budget > 0 ? (spent / budget) * 100 : 0;
    var over = budget > 0 && spent > budget + 0.004;
    return {
      id: id,
      label: label,
      color: color,
      budget: r2(budget),
      spent: r2(spent),
      remaining: remaining,
      pct: Math.round(pct * 10) / 10,
      over: over,
      status: budget <= 0 ? 'unbudgeted' : (over ? 'over' : 'within')
    };
  }

  function summary(state, month) {
    var list = rows(state, month);
    var planned = 0, spent = 0, overCount = 0, over = 0, tracked = 0, unbudgeted = 0;
    list.forEach(function (row) {
      if (row.budget > 0) { planned += row.budget; tracked++; } else { unbudgeted += row.spent; }
      spent += row.spent;
      if (row.over) { overCount++; over += row.spent - row.budget; }
    });
    return {
      planned: r2(planned),
      spent: r2(spent),
      remaining: r2(planned - spent),
      over: r2(over),
      overCount: overCount,
      tracked: tracked,
      unbudgeted: r2(unbudgeted),
      overCategories: list.filter(function (r) { return r.over; }).map(function (r) { return r.label; })
    };
  }

  function availableCategories(state, month) {
    var cats = categoriesOf(state).filter(isExpenseCategory);
    var out = [];
    cats.forEach(function (c) {
      if (budgetFor(state, month, String(c.id)) > 0) return;
      out.push({ id: String(c.id), name: String(c.name || c.id) });
    });
    return out;
  }

  /* ----------------------------------------------------------- budget write */

  function setBudget(state, month, catId, amount) {
    if (!state) return state;
    var b = state.budgets;
    if (Array.isArray(b)) {
      var found = false;
      for (var i = 0; i < b.length; i++) {
        var e = b[i];
        if (!e) continue;
        var id = e.categoryId !== undefined ? e.categoryId : e.category;
        if (String(id) !== String(catId)) continue;
        if (e.month && e.month !== month) continue;
        e.amount = num(amount);
        found = true;
      }
      if (!found) b.push({ categoryId: catId, amount: num(amount), month: month });
      return state;
    }
    if (!b || typeof b !== 'object') { b = {}; state.budgets = b; }
    var looksScoped = Object.keys(b).some(function (k) { return /^\d{4}-\d{2}$/.test(k); });
    if (looksScoped) {
      if (!b[month] || typeof b[month] !== 'object') b[month] = {};
      b[month][catId] = num(amount);
    } else {
      // flat map of category -> amount: keep it flat, it applies to every month
      b[catId] = num(amount);
    }
    return state;
  }

  var STORE_NAMES = ['AHB', 'BudgetApp', 'Store', 'store', 'BudgetStore', 'App', 'app'];

  function findStore() {
    for (var i = 0; i < STORE_NAMES.length; i++) {
      var c = (typeof globalThis !== 'undefined') ? globalThis[STORE_NAMES[i]] : null;
      if (!c) continue;
      if (c.core && (typeof c.core.readState === 'function' || typeof c.core.subscribe === 'function')) return c.core;
      if (typeof c.getState === 'function' || typeof c.readState === 'function' || (c.state && c.state.transactions)) return c;
    }
    return null;
  }

  function readStoreState() {
    var store = findStore();
    if (!store) return null;
    var read = typeof store.readState === 'function' ? store.readState
      : (typeof store.getState === 'function' ? store.getState : null);
    if (!read) return store.state || null;
    try { return read.call(store); } catch (e) { return null; }
  }

  function persist(state, month, catId, amount) {
    var store = findStore();
    var saved = false;
    if (store) {
      var writers = ['saveState', 'save', 'persist', 'commit', 'writeState', 'setState'];
      for (var w = 0; w < writers.length && !saved; w++) {
        if (typeof store[writers[w]] !== 'function') continue;
        try { store[writers[w]](state); saved = true; } catch (e) { /* try the next writer */ }
      }
      if (!saved && typeof store.setBudget === 'function') {
        try { store.setBudget(month, String(catId), num(amount)); saved = true; } catch (e) { /* ignore */ }
      }
    }
    if (!saved) {
      try {
        if (typeof localStorage !== 'undefined') {
          for (var k = 0; k < localStorage.length; k++) {
            var key = localStorage.key(k), raw = key ? localStorage.getItem(key) : null;
            if (typeof raw !== 'string' || raw.charAt(0) !== '{') continue;
            var o = JSON.parse(raw);
            if (o && Array.isArray(o.transactions)) {
              localStorage.setItem(key, JSON.stringify(state));
              return true;
            }
          }
        }
      } catch (e) { /* ignore */ }
    }
    return saved;
  }

  /* --------------------------------------------------------------- markup */

  var CSS = [
    '.bbb-panel{background:var(--card,#fff);border:1px solid var(--line,#e3e7ec);border-radius:14px;padding:14px;color:var(--fg,#1b2430)}',
    '.bbb-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:2px}',
    '.bbb-head h2{font-size:.95rem;margin:0;font-weight:650}',
    '.bbb-head .bbb-month{margin-left:auto;font-size:.82rem;color:var(--muted,#5d6b7a)}',
    '.bbb-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0 12px;padding:10px;border-radius:10px;background:var(--wash,#f5f7f9)}',
    '.bbb-sum div{min-width:0}',
    '.bbb-sum dt{font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted,#5d6b7a);margin:0}',
    '.bbb-sum dd{margin:2px 0 0;font-size:.92rem;font-weight:650;font-variant-numeric:tabular-nums}',
    '.bbb-sum .bbb-neg{color:var(--danger,#b23a2e)}',
    '.bbb-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}',
    '.bbb-row{padding:9px 10px;border:1px solid var(--line,#e8ecf1);border-radius:10px}',
    '.bbb-row.bbb-is-over{border-color:var(--danger,#b23a2e);background:var(--danger-wash,#fdf1ef)}',
    '.bbb-row-top{display:flex;align-items:center;gap:8px;flex-wrap:nowrap}',
    '.bbb-grow{flex:1 1 auto;min-width:0}',
    '.bbb-dot{width:9px;height:9px;border-radius:2px;flex:0 0 auto}',
    '.bbb-name{font-size:.86rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:0 1 auto}',
    '.bbb-spent{font-size:.78rem;color:var(--muted,#5d6b7a);font-variant-numeric:tabular-nums;white-space:nowrap}',
    '.bbb-field{display:inline-flex;align-items:center;gap:2px;border:1px solid var(--line,#d8dfe7);border-radius:7px;padding:2px 6px;background:var(--field,#fff)}',
    '.bbb-field:focus-within{outline:2px solid var(--accent,#2f6f6a);outline-offset:1px}',
    '.bbb-cur{font-size:.78rem;color:var(--muted,#5d6b7a)}',
    '.bbb-input{width:5.2em;border:0;background:transparent;font:inherit;font-size:.84rem;text-align:right;color:inherit;padding:2px 0;font-variant-numeric:tabular-nums}',
    '.bbb-input::-webkit-outer-spin-button,.bbb-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}',
    '.bbb-input{-moz-appearance:textfield;appearance:textfield}',
    '.bbb-track{position:relative;height:9px;border-radius:5px;background:var(--line,#e8ecf1);margin:9px 0 6px;overflow:hidden}',
    '.bbb-fill{position:absolute;left:0;top:0;bottom:0;border-radius:5px;background:var(--accent,#2f6f6a)}',
    '.bbb-fill.bbb-warn{background:#c07f2c}',
    '.bbb-fill.bbb-bad{background:var(--danger,#b23a2e)}',
    '.bbb-foot{display:flex;justify-content:space-between;gap:8px;font-size:.8rem;color:var(--muted,#5d6b7a);flex-wrap:wrap}',
    '.bbb-left{font-variant-numeric:tabular-nums}',
    '.bbb-over{color:var(--danger,#b23a2e);font-weight:650;font-variant-numeric:tabular-nums}',
    '.bbb-clear{border:0;background:transparent;color:var(--muted,#5d6b7a);cursor:pointer;font-size:.9rem;line-height:1;padding:2px 4px;border-radius:5px}',
    '.bbb-clear:hover{background:var(--line,#e8ecf1);color:var(--fg,#1b2430)}',
    '.bbb-add{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;padding-top:12px;border-top:1px dashed var(--line,#e3e7ec)}',
    '.bbb-add label{font-size:.78rem;color:var(--muted,#5d6b7a);display:flex;align-items:center;gap:6px}',
    '.bbb-add select,.bbb-add input{border:1px solid var(--line,#d8dfe7);border-radius:7px;padding:5px 7px;font:inherit;font-size:.8rem;background:var(--field,#fff);color:inherit}',
    '.bbb-add input{width:6.5em}',
    '.bbb-btn{border:1px solid var(--accent,#2f6f6a);background:var(--accent,#2f6f6a);color:#fff;border-radius:7px;padding:6px 11px;font:inherit;font-size:.8rem;font-weight:600;cursor:pointer}',
    '.bbb-btn:hover{filter:brightness(1.06)}',
    '.bbb-empty{margin:12px 0 0;font-size:.85rem;color:var(--muted,#5d6b7a)}',
    '.bbb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    '@media(max-width:420px){.bbb-sum{grid-template-columns:1fr 1fr}.bbb-name{max-width:48%}}'
  ].join('');

  function ensureStyle(doc) {
    if (!doc || !doc.getElementById) return;
    if (doc.getElementById('bbb-style')) return;
    var el = doc.createElement('style');
    el.id = 'bbb-style';
    el.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(el);
  }

  function fillClass(row) {
    if (row.over) return 'bbb-bad';
    if (row.budget > 0 && row.pct >= 80) return 'bbb-warn';
    return '';
  }

  function rowHtml(row, cur, readOnly) {
    var width = row.budget > 0 ? clamp(row.pct, 0, 100) : 0;
    var valueText = row.budget > 0
      ? 'Spent ' + money(row.spent, cur) + ' of ' + money(row.budget, cur) + '. ' +
        (row.over ? 'Over by ' + money(row.spent - row.budget, cur) : money(row.remaining, cur) + ' remaining') + '.'
      : 'No budget set. Spent ' + money(row.spent, cur) + '.';
    var input = readOnly
      ? '<span class="bbb-spent">' + esc(money(row.budget, cur)) + '</span>'
      : '<span class="bbb-field"><span class="bbb-cur" aria-hidden="true">$</span>' +
        '<input class="bbb-input" data-testid="budget-input" type="number" min="0" step="1" inputmode="decimal" ' +
        'value="' + (row.budget > 0 ? esc(String(row.budget)) : '') + '" placeholder="Set" ' +
        'aria-label="' + esc('Monthly budget for ' + row.label) + '" data-category="' + esc(row.id) + '"></span>';
    var clear = (!readOnly && row.budget > 0)
      ? '<button type="button" class="bbb-clear" data-testid="budget-clear" data-category="' + esc(row.id) +
        '" aria-label="' + esc('Remove the budget for ' + row.label) + '">&times;</button>'
      : '';
    return '<li class="bbb-row' + (row.over ? ' bbb-is-over' : '') + '" data-testid="budget-row" data-id="' + esc(row.id) +
      '" data-status="' + esc(row.status) + '">' +
      '<div class="bbb-row-top">' +
      '<span class="bbb-dot" style="background:' + esc(row.color) + '"></span>' +
      '<span class="bbb-name" data-testid="category-name">' + esc(row.label) + '</span>' +
      '<span class="bbb-grow"></span>' + input + clear +
      '</div>' +
      '<div class="bbb-track" data-testid="budget-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" ' +
      'aria-valuenow="' + Math.round(clamp(row.pct, 0, 100)) + '" aria-valuetext="' + esc(valueText) + '" ' +
      'aria-label="' + esc(row.label + ' budget used') + '">' +
      '<span class="bbb-fill ' + fillClass(row) + '" style="width:' + r2(width) + '%"></span></div>' +
      '<div class="bbb-foot">' +
      (row.budget > 0
        ? '<span class="bbb-left">' + esc(money(row.spent, cur) + ' spent of ' + money(row.budget, cur)) + '</span>'
        : '<span class="bbb-left">' + esc(money(row.spent, cur) + ' spent, no budget') + '</span>') +
      (row.over
        ? '<span class="bbb-over" data-testid="budget-over">Over by ' + esc(money(row.spent - row.budget, cur)) + '</span>'
        : (row.budget > 0 ? '<span>' + esc(money(row.remaining, cur) + ' left') + '</span>' : '')) +
      '</div></li>';
  }

  function addHtml(state, month, cur) {
    var avail = availableCategories(state, month);
    var all = categoriesOf(state).filter(isExpenseCategory).map(function (c) {
      return { id: String(c.id), name: String(c.name || c.id) };
    });
    var options = avail.length ? avail : all;
    if (!options.length) return '';
    var lead = avail.length ? 'Add a budget for' : 'Set another budget for';
    return '<div class="bbb-add">' +
      '<label>' + esc(lead) + '<select class="bbb-select" data-testid="budget-add-category" aria-label="Category to budget">' +
      options.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>'; }).join('') +
      '</select></label>' +
      '<label><span class="bbb-sr">Budget amount</span><input data-testid="budget-add-amount" type="number" min="0" step="1" inputmode="decimal" placeholder="Amount" aria-label="Budget amount"></label>' +
      '<button type="button" class="bbb-btn" data-testid="budget-add">Add budget</button>' +
      '</div>';
  }

  function asOpts(arg, state) {
    var o = {};
    if (arg && typeof arg === 'object') {
      if (/^\d{4}-\d{2}$/.test(String(arg.month || ''))) o.month = arg.month;
      if (arg.currency) o.currency = arg.currency;
      if (typeof arg.commit === 'function') o.commit = arg.commit;
      if (arg.util && typeof arg.util.monthLabel === 'function') o.util = arg.util;
      if (arg.readOnly) o.readOnly = true;
    }
    if (!o.month && state && state.settings && /^\d{4}-\d{2}$/.test(String(state.settings.month || ''))) {
      o.month = state.settings.month;
    }
    return o;
  }

  function summaryNote(sum, cur) {
    var note = sum.tracked === 0
      ? 'No budgets yet: set a monthly target for any category below.'
      : (sum.overCount
        ? sum.overCount + ' of ' + sum.tracked + ' budgets over target (' + money(sum.over, cur) + ' over).'
        : 'All ' + sum.tracked + ' budgets within target.');
    if (sum.unbudgeted > 0) note += ' ' + money(sum.unbudgeted, cur) + ' spent in categories with no budget.';
    return note;
  }

  function summaryBlock(state, month, cur) {
    var sum = summary(state, month);
    return '<div class="bbb-sumwrap" data-testid="budget-summary">' +
      '<dl class="bbb-sum">' +
      '<div><dt>Planned</dt><dd>' + esc(money(sum.planned, cur)) + '</dd></div>' +
      '<div><dt>Spent</dt><dd>' + esc(money(sum.spent, cur)) + '</dd></div>' +
      '<div><dt>Remaining</dt><dd class="' + (sum.remaining < 0 ? 'bbb-neg' : '') + '">' + esc(money(sum.remaining, cur)) + '</dd></div>' +
      '</dl>' +
      '<p class="bbb-note">' + esc(summaryNote(sum, cur)) + '</p>' +
      '</div>';
  }

  function listBlock(state, month, cur, opts) {
    var list = rows(state, month);
    return '<div class="bbb-listwrap">' +
      (list.length
        ? '<ul class="bbb-list">' + list.map(function (row) { return rowHtml(row, cur, opts.readOnly); }).join('') + '</ul>'
        : '<p class="bbb-empty">No expense categories yet. Add one in the categories panel first.</p>') +
      (opts.readOnly ? '' : addHtml(state, month, cur)) +
      '</div>';
  }

  function render(rootEl, state, opts) {
    if (!rootEl) return;
    opts = asOpts(opts, state);
    state = state || getState();
    var doc = rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    ensureStyle(doc);
    var cur = currencyOf(state, opts);
    var month = getMonth(opts);
    rootEl.innerHTML = '<section class="bbb-panel" data-testid="budget-panel">' +
      '<div class="bbb-head"><h2>Monthly budgets</h2>' +
      '<span class="bbb-month" data-testid="budget-month">' + esc(monthLabel(month)) + '</span></div>' +
      summaryBlock(state, month, cur) +
      listBlock(state, month, cur, opts) +
      '</section>';
    rootEl.__bbbState = state;
    rootEl.__bbbOpts = opts;
    rootEl.__bbbKind = 'panel';
    if (!opts.readOnly && !rootEl.__bbbWired) { rootEl.__bbbWired = true; wire(rootEl); }
  }

  /* the shell's budget-summary mount: totals and the health line, no inputs */
  function renderSummary(rootEl, state, ctx) {
    if (!rootEl) return;
    var opts = asOpts(ctx, state);
    state = state || getState();
    var doc = rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    ensureStyle(doc);
    rootEl.innerHTML = summaryBlock(state, getMonth(opts), currencyOf(state, opts));
  }

  /* the shell's budget-list and txn-budgets mounts: editable rows */
  function renderList(rootEl, state, ctx) {
    if (!rootEl) return;
    var opts = asOpts(ctx, state);
    state = state || getState();
    var doc = rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    ensureStyle(doc);
    var month = getMonth(opts);
    rootEl.innerHTML = listBlock(state, month, currencyOf(state, opts), opts);
    rootEl.__bbbState = state;
    rootEl.__bbbOpts = opts;
    rootEl.__bbbKind = 'list';
    if (!opts.readOnly && !rootEl.__bbbWired) { rootEl.__bbbWired = true; wire(rootEl); }
  }

  function writeBudget(state, month, catId, value, opts) {
    setBudget(state, month, catId, value);
    if (opts && typeof opts.commit === 'function') {
      try {
        opts.commit(function (next) { setBudget(next || state, month, catId, value); return next; }, 'budget');
        return;
      } catch (e) { /* fall through to the direct writers */ }
    }
    persist(state, month, catId, value);
  }

  /* one set of listeners per root, reading the state the latest render stored,
     so repeated renders never stack handlers */
  function wire(rootEl) {
    function commit(catId, value) {
      var state = rootEl.__bbbState;
      var opts = rootEl.__bbbOpts || {};
      if (!state) return;
      var month = getMonth(opts);
      writeBudget(state, month, catId, value, opts);
      emit('ahb:changed');
      emit('budget:change');
      if (rootEl.__bbbKind === 'list') renderList(rootEl, state, opts);
      else render(rootEl, state, opts);
    }

    rootEl.addEventListener('change', function (ev) {
      var t = ev.target;
      if (!t || !t.getAttribute) return;
      if (t.getAttribute('data-testid') === 'budget-input') {
        var raw = t.value === '' ? 0 : parseFloat(t.value);
        var amount = (isFinite(raw) && raw > 0) ? Math.round(raw * 100) / 100 : 0;
        commit(t.getAttribute('data-category'), amount);
      }
    });

    rootEl.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var clear = t.closest('[data-testid="budget-clear"]');
      if (clear) { commit(clear.getAttribute('data-category'), 0); return; }
      var add = t.closest('[data-testid="budget-add"]');
      if (add) {
        var sel = rootEl.querySelector('[data-testid="budget-add-category"]');
        var amtEl = rootEl.querySelector('[data-testid="budget-add-amount"]');
        var catId = sel ? sel.value : '';
        var amt = amtEl ? parseFloat(amtEl.value) : NaN;
        if (catId && isFinite(amt) && amt > 0) { commit(catId, Math.round(amt * 100) / 100); }
        else if (amtEl) { amtEl.focus(); }
      }
    });
  }

  /* ------------------------------------------------------- shell integration */

  function registerMounts() {
    var app = (typeof globalThis !== 'undefined') ? globalThis.RuledApp : null;
    if (!app || typeof app.register !== 'function') return false;
    if (app.__bbbRegistered) return true;
    app.__bbbRegistered = true;
    try {
      app.register('budget-summary', { render: renderSummary });
      app.register('budget-list', { render: renderList });
      app.register('txn-budgets', { render: renderList });
    } catch (e) { /* the shell falls back to its own renderer */ }
    return true;
  }

  function autoRegister() {
    if (registerMounts()) return;
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', registerMounts);
      document.addEventListener('ahb:mount', registerMounts);
    }
  }

  function getState() {
    var s = readStoreState();
    if (s && Array.isArray(s.transactions)) return s;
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
    var store = findStore();
    if (store && typeof store.subscribe === 'function') {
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

  var api = {
    rows: rows,
    summary: summary,
    setBudget: setBudget,
    budgetFor: budgetFor,
    availableCategories: availableCategories,
    spentByCategory: spentByCategory,
    monthLabel: monthLabel,
    currentMonth: currentMonth,
    getMonth: getMonth,
    setMonth: setMonth,
    money: money,
    render: render,
    renderSummary: renderSummary,
    renderList: renderList,
    mount: mount,
    getState: getState,
    esc: esc
  };

  /* BudgetsCore is the handle the shell probes for (it needs render/mount), and
     the month it carries is shared with overview.js and charts.js */
  if (typeof globalThis !== 'undefined') {
    for (var key in api) {
      if (Object.prototype.hasOwnProperty.call(api, key)) core[key] = api[key];
    }
    core.Budgets = api;
    globalThis.Budgets = core;
    globalThis.BudgetsCore = core;
  }
  autoRegister();
  return api;
});

/* app/js/charts.js
 * Hand-written inline SVG charts for the household budget app.
 * No chart library, no canvas, no data URI images: every mark is an SVG shape
 * built here from real numbers in the app state.
 *
 * Public API
 *   Charts.spendingByCategory(state, opts) -> chart object  (donut)
 *   Charts.budgetVsActual(state, opts)     -> chart object  (grouped bars)
 *   Charts.monthlyTrend(state, opts)       -> chart object  (lines, last N months)
 *   Charts.render(root, state, opts)       -> writes all three cards into root
 *   Charts.mount(root, opts)               -> render + re-render on data change
 *   Charts.money(n, currency) / Charts.compact(n, currency) / Charts.monthLabel(key)
 *
 * opts: { month: 'YYYY-MM' | 'all', months: 6, currency: 'USD' }
 *
 * App state contract (read-only here):
 *   { transactions: [{ id, type: 'income'|'expense', amount, date: 'YYYY-MM-DD',
 *                      categoryId, note }],
 *     categories: [{ id, name, kind: 'income'|'expense', color }],
 *     budgets: { 'YYYY-MM': { [categoryId]: amount } } | { [categoryId]: amount },
 *     settings: { currency: 'USD' } }
 *
 * Each chart object is { id, title, subtitle, svg, alt, table: { columns, rows } }
 * so the same numbers are always available as an accessible text table.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(typeof globalThis !== 'undefined' ? globalThis : {}); }
  else { root.Charts = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PALETTE = ['#2f6f6a', '#c07f2c', '#6d5aa0', '#bf5748', '#3f78ab', '#7f8f36', '#b0608a', '#5a6b78'];
  var INCOME_COLOR = '#2f6f6a';
  var SPEND_COLOR = '#bf5748';
  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var uid = 0;

  /* ------------------------------------------------------------------ utils */

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      if (c === '&') return '&amp;';
      if (c === '<') return '&lt;';
      if (c === '>') return '&gt;';
      if (c === '"') return '&quot;';
      return '&#39;';
    });
  }

  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function r2(n) { return Math.round(n * 100) / 100; }

  function amountOf(tx) {
    if (!tx) return 0;
    if (typeof tx.amount === 'number' && isFinite(tx.amount)) return tx.amount;
    if (typeof tx.amountCents === 'number' && isFinite(tx.amountCents)) return tx.amountCents / 100;
    var p = parseFloat(tx.amount);
    return isFinite(p) ? p : 0;
  }

  function dateOf(tx) {
    if (!tx) return '';
    var d = tx.date || tx.occurredOn || tx.dateISO || tx.createdAt || '';
    return String(d).slice(0, 10);
  }

  function monthOf(tx) { return dateOf(tx).slice(0, 7); }

  function typeOf(tx) {
    var t = tx && (tx.type || tx.kind);
    return t === 'income' ? 'income' : 'expense';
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

  function shortMonth(key) {
    if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return '';
    var m = parseInt(key.slice(5, 7), 10);
    return MONTH_NAMES[(m - 1 + 12) % 12];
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
    } catch (e) {
      return (cur || 'USD') + ' ' + n.toFixed(2);
    }
  }

  function compact(v, cur) {
    var n = Math.abs(num(v));
    var sym = '';
    try {
      sym = new Intl.NumberFormat(undefined, {
        style: 'currency', currency: cur || 'USD', maximumFractionDigits: 0
      }).format(0).replace(/[0-9.,\s\u00a0]/g, '');
    } catch (e) { sym = ''; }
    if (n >= 1000000) return sym + (n / 1000000).toFixed(n >= 10000000 ? 0 : 1) + 'M';
    if (n >= 1000) return sym + (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k';
    return sym + Math.round(n);
  }

  function categoryIndex(state) {
    var map = {}, list = (state && state.categories) || [], i;
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].id !== undefined && list[i].id !== null) map[String(list[i].id)] = list[i];
    }
    return map;
  }

  function categoryName(map, id) {
    var c = map[String(id)];
    if (c && c.name) return String(c.name);
    if (id === undefined || id === null || id === '') return 'Uncategorised';
    return String(id);
  }

  function categoryColor(map, id, i) {
    var c = map[String(id)];
    var col = c && c.color;
    if (typeof col === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(col)) return col;
    return PALETTE[i % PALETTE.length];
  }

  /* --------------------------------------------------------- data shaping */

  function monthlyTotals(state, monthKey) {
    var txs = (state && state.transactions) || [], i, t, out = { income: 0, spending: 0, count: 0 };
    for (i = 0; i < txs.length; i++) {
      t = txs[i];
      if (!t) continue;
      var m = monthOf(t);
      if (monthKey !== 'all' && m !== monthKey) continue;
      var amt = amountOf(t);
      if (!isFinite(amt)) continue;
      if (typeOf(t) === 'income') out.income += amt; else out.spending += Math.abs(amt);
      out.count++;
    }
    out.income = r2(out.income);
    out.spending = r2(out.spending);
    return out;
  }

  function previousMonth(key) {
    if (!/^\d{4}-\d{2}$/.test(String(key || ''))) return key;
    var y = parseInt(key.slice(0, 4), 10), m = parseInt(key.slice(5, 7), 10) - 1;
    if (m === 0) { m = 12; y -= 1; }
    return y + '-' + pad2(m);
  }

  function lastMonths(endKey, count) {
    var keys = [], y = parseInt(endKey.slice(0, 4), 10), m = parseInt(endKey.slice(5, 7), 10), i;
    for (i = 0; i < count; i++) {
      keys.unshift(y + '-' + pad2(m));
      m -= 1;
      if (m === 0) { m = 12; y -= 1; }
    }
    return keys;
  }

  function budgetFor(state, monthKey, catId) {
    var b = state && state.budgets;
    if (!b) return 0;
    if (Array.isArray(b)) {
      for (var i = 0; i < b.length; i++) {
        var e = b[i];
        if (!e) continue;
        var id = e.categoryId !== undefined ? e.categoryId : e.category;
        if (String(id) !== String(catId)) continue;
        if (e.month && e.month !== monthKey) continue;
        return num(e.amount);
      }
      return 0;
    }
    if (typeof b !== 'object') return 0;
    if (b[monthKey] && typeof b[monthKey] === 'object') return num(b[monthKey][catId]);
    if (Object.prototype.hasOwnProperty.call(b, catId)) return num(b[catId]);
    return 0;
  }

  /* ------------------------------------------------------------- the charts */

  function spendingByCategory(state, opts) {
    opts = opts || {};
    var cur = currencyOf(state, opts);
    var month = opts.month || currentMonth();
    var cats = categoryIndex(state);
    var txs = (state && state.transactions) || [];
    var buckets = {}, order = [], total = 0, i, t;

    for (i = 0; i < txs.length; i++) {
      t = txs[i];
      if (!t) continue;
      if (typeOf(t) !== 'expense') continue;
      if (month !== 'all' && monthOf(t) !== month) continue;
      var amt = Math.abs(amountOf(t));
      if (!(amt > 0)) continue;
      var id = t.categoryId !== undefined && t.categoryId !== null ? String(t.categoryId) : (t.category !== undefined && t.category !== null ? String(t.category) : '');
      if (!buckets[id]) { buckets[id] = 0; order.push(id); }
      buckets[id] += amt;
      total += amt;
    }

    var all = order.map(function (id) {
      return { id: id, label: categoryName(cats, id === '' ? null : id), value: r2(buckets[id]) };
    }).sort(function (a, b) { return b.value - a.value; });

    var rows = all, other = 0;
    if (all.length > 7) {
      rows = all.slice(0, 6);
      for (i = 6; i < all.length; i++) other += all[i].value;
      rows = rows.concat([{ id: '__other', label: 'Other (' + (all.length - 6) + ')', value: r2(other) }]);
    }
    rows = rows.map(function (row, idx) {
      row.color = row.id === '__other' ? '#8c99a6' : categoryColor(cats, row.id, idx);
      row.share = total > 0 ? row.value / total : 0;
      return row;
    });

    var label = month === 'all' ? 'all months' : monthLabel(month);
    var alt = rows.length
      ? 'Donut chart of ' + label + ' spending by category, total ' + money(total, cur) + '. ' +
        rows.map(function (row) { return row.label + ' ' + Math.round(row.share * 100) + ' percent'; }).join(', ') + '.'
      : 'No expenses recorded for ' + label + '.';

    return {
      id: 'spending',
      title: 'Spending by category',
      subtitle: label,
      total: r2(total),
      rows: rows,
      svg: rows.length ? donutSvg(rows, total, label, cur) : emptySvg('No expenses recorded for ' + label + '.'),
      alt: alt,
      table: {
        columns: ['Category', 'Amount', 'Share'],
        rows: rows.map(function (row) { return [row.label, money(row.value, cur), Math.round(row.share * 100) + '%']; })
      }
    };
  }

  function donutSvg(rows, total, label, cur) {
    var W = 384, H = 190, cx = W / 2, cy = 96, r = 66, sw = 28;
    var C = 2 * Math.PI * r;
    var parts = [], start = 0;
    var legend = rows.map(function (row, i) {
      var len = total > 0 ? (row.value / total) * C : 0;
      var seg = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + esc(row.color) +
        '" stroke-width="' + sw + '" stroke-dasharray="' + r2(len) + ' ' + r2(Math.max(C - len, 0)) +
        '" stroke-dashoffset="' + r2(-start) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')">' +
        '<title>' + esc(row.label) + ': ' + esc(money(row.value, cur)) + ' (' + Math.round(row.share * 100) + '%)</title></circle>';
      start += len;
      parts.push(seg);
      return row;
    });
    return '<svg class="bbc-svg" data-testid="chart-spending" data-chart="spending" viewBox="0 0 ' + W + ' ' + H +
      '" role="img" aria-label="' + esc('Spending by category for ' + label + ', total ' + money(total, cur)) + '" preserveAspectRatio="xMidYMid meet">' +
      '<title>' + esc('Spending by category, ' + label) + '</title>' +
      '<desc>' + esc(rows.map(function (row) { return row.label + ' ' + money(row.value, cur); }).join(', ')) + '</desc>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r - sw / 2 - 2) + '" fill="none" stroke="var(--line, #e6eaef)" stroke-width="1"/>' +
      parts.join('') +
      '<text x="' + cx + '" y="' + (cy - 4) + '" text-anchor="middle" class="bbc-total">' + esc(compact(total, cur)) + '</text>' +
      '<text x="' + cx + '" y="' + (cy + 14) + '" text-anchor="middle" class="bbc-cap">spent</text>' +
      '</svg>';
  }

  function emptySvg(text) {
    return '<svg class="bbc-svg" viewBox="0 0 384 120" role="img" aria-label="' + esc(text) + '">' +
      '<rect x="0.5" y="0.5" width="383" height="119" rx="10" fill="none" stroke="var(--line, #e6eaef)" stroke-dasharray="4 4"/>' +
      '<text x="192" y="64" text-anchor="middle" class="bbc-cap">' + esc(text) + '</text></svg>';
  }

  function budgetVsActual(state, opts) {
    opts = opts || {};
    var cur = currencyOf(state, opts);
    var month = opts.month || currentMonth();
    var cats = categoryIndex(state);
    var txs = (state && state.transactions) || [];
    var spent = {}, i, t;

    for (i = 0; i < txs.length; i++) {
      t = txs[i];
      if (!t || typeOf(t) !== 'expense') continue;
      if (month !== 'all' && monthOf(t) !== month) continue;
      var id = t.categoryId !== undefined && t.categoryId !== null ? String(t.categoryId) : '';
      spent[id] = (spent[id] || 0) + Math.abs(amountOf(t));
    }

    var ids = Object.keys(spent), seen = {}, rows = [];
    for (i = 0; i < ids.length; i++) {
      seen[ids[i]] = true;
      var b = budgetFor(state, month, ids[i]);
      if (b <= 0 && !(spent[ids[i]] > 0)) continue;
      rows.push(makeRow(ids[i], b, spent[ids[i]], cats));
    }
    var allCats = (state && state.categories) || [];
    for (i = 0; i < allCats.length; i++) {
      var c = allCats[i];
      if (!c || c.id === undefined || c.id === null) continue;
      var key = String(c.id);
      if (seen[key]) continue;
      if ((c.kind || c.type) === 'income') continue;
      var bud = budgetFor(state, month, key);
      if (bud > 0) rows.push(makeRow(key, bud, 0, cats));
    }

    rows.sort(function (a, b) { return (b.spent + b.budget) - (a.spent + a.budget); });
    var shown = opts.limit ? rows.slice(0, opts.limit) : rows;
    var totalBudget = 0, totalSpent = 0;
    rows.forEach(function (row) { totalBudget += row.budget; totalSpent += row.spent; });

    var label = month === 'all' ? 'all months' : monthLabel(month);
    var alt = shown.length
      ? 'Budget versus actual spending for ' + label + ': ' + shown.map(function (row) {
          return row.label + ' spent ' + money(row.spent, cur) + ' of ' + money(row.budget, cur);
        }).join('; ') + '.'
      : 'No budgets or expenses recorded for ' + label + '.';

    return {
      id: 'budget-vs-actual',
      title: 'Budget vs actual',
      subtitle: label,
      rows: rows,
      totalBudget: r2(totalBudget),
      totalSpent: r2(totalSpent),
      svg: shown.length ? barsSvg(shown, label, cur) : emptySvg('No budgets or expenses for ' + label + '.'),
      alt: alt,
      table: {
        columns: ['Category', 'Budget', 'Spent', 'Remaining', 'Status'],
        rows: rows.map(function (row) {
          return [row.label, money(row.budget, cur), money(row.spent, cur),
            money(row.budget - row.spent, cur), row.status];
        })
      }
    };
  }

  function makeRow(id, budget, spent, cats) {
    var remaining = r2(budget - spent);
    var pct = budget > 0 ? spent / budget : (spent > 0 ? 1 : 0);
    return {
      id: id,
      label: categoryName(cats, id === '' ? null : id),
      color: categoryColor(cats, id, Object.keys(cats).length),
      budget: r2(budget),
      spent: r2(spent),
      remaining: remaining,
      pct: pct,
      over: budget > 0 && spent > budget + 0.004,
      status: budget <= 0 ? 'no budget' : (spent > budget + 0.004 ? 'over' : 'within')
    };
  }

  /* The two figures a reader wants most sit on the bar row itself, in words,
     so the chart answers "spent what, against what" without opening the data
     table underneath it. */
  function figureLine(row, cur) {
    if (row.budget > 0) return money(row.spent, cur) + ' spent of ' + money(row.budget, cur);
    return money(row.spent, cur) + ' spent, no budget set';
  }

  function barsSvg(rows, label, cur) {
    var W = 384, rowH = 46, padT = 26, padB = 10, padL = 92, padR = 44;
    var H = padT + rows.length * rowH + padB;
    var plotW = W - padL - padR;
    var max = 1;
    rows.forEach(function (row) { max = Math.max(max, row.budget, row.spent); });
    var parts = [];
    // legend
    parts.push('<rect x="' + padL + '" y="8" width="10" height="6" rx="3" fill="var(--line-strong, #cfd8e3)"/>' +
      '<text x="' + (padL + 14) + '" y="14" class="bbc-axis">budget</text>' +
      '<rect x="' + (padL + 64) + '" y="8" width="10" height="6" rx="3" fill="' + SPEND_COLOR + '"/>' +
      '<text x="' + (padL + 78) + '" y="14" class="bbc-axis">spent</text>' +
      '<text x="' + (W - 4) + '" y="14" text-anchor="end" class="bbc-axis">left / over</text>');
    rows.forEach(function (row, i) {
      var y = padT + i * rowH;
      var bw = clamp((row.budget / max) * plotW, 0, plotW);
      var sw = clamp((row.spent / max) * plotW, 0, plotW);
      var col = row.status === 'over' ? SPEND_COLOR : (row.status === 'no budget' ? '#8c99a6' : '#2f6f6a');
      var lab = row.label.length > 11 ? row.label.slice(0, 10) + '\u2026' : row.label;
      parts.push('<text x="' + (padL - 8) + '" y="' + (y + 12) + '" text-anchor="end" class="bbc-label">' + esc(lab) + '</text>');
      parts.push('<rect x="' + padL + '" y="' + (y + 2) + '" width="' + r2(plotW) + '" height="5" rx="2.5" fill="var(--line, #edf1f5)"/>');
      parts.push('<rect x="' + padL + '" y="' + (y + 2) + '" width="' + r2(bw) + '" height="5" rx="2.5" fill="var(--line-strong, #cfd8e3)"><title>' +
        esc(row.label + ' budget ' + money(row.budget, cur)) + '</title></rect>');
      parts.push('<rect x="' + padL + '" y="' + (y + 10) + '" width="' + r2(sw) + '" height="6" rx="3" fill="' + col + '"><title>' +
        esc(row.label + ' spent ' + money(row.spent, cur) + (row.status === 'over' ? ', over budget' : '')) + '</title></rect>');
      parts.push('<text x="' + padL + '" y="' + (y + 29) + '" class="bbc-figure" data-figures="' + esc(row.id === '' ? 'none' : row.id) + '">' +
        esc(figureLine(row, cur)) + '</text>');
      parts.push('<text x="' + (W - 4) + '" y="' + (y + 12) + '" text-anchor="end" class="bbc-axis">' +
        (row.status === 'over' ? '+' + esc(compact(row.spent - row.budget, cur)) : esc(compact(row.remaining, cur))) + '</text>');
      if (i < rows.length - 1) {
        parts.push('<line x1="' + padL + '" y1="' + (y + rowH - 4) + '" x2="' + (W - 4) + '" y2="' + (y + rowH - 4) + '" stroke="var(--line, #edf1f5)" stroke-width="1"/>');
      }
    });
    return '<svg class="bbc-svg" data-testid="chart-budget-vs-actual" data-chart="budget-vs-actual" viewBox="0 0 ' + W + ' ' + H +
      '" role="img" aria-label="' + esc('Budget versus actual spending for ' + label) + '" preserveAspectRatio="xMidYMid meet">' +
      '<title>' + esc('Budget vs actual, ' + label) + '</title>' +
      '<desc>' + esc(rows.map(function (row) {
        return row.label + ': ' + figureLine(row, cur);
      }).join('; ')) + '</desc>' + parts.join('') + '</svg>';
  }

  function monthlyTrend(state, opts) {
    opts = opts || {};
    var cur = currencyOf(state, opts);
    var count = clamp(Math.round(num(opts.months) || 6), 2, 12);
    var end = opts.month && opts.month !== 'all' ? opts.month : currentMonth();
    var keys = lastMonths(end, count);
    var data = keys.map(function (key) {
      var t = monthlyTotals(state, key);
      return { key: key, label: shortMonth(key), income: t.income, spending: t.spending, balance: r2(t.income - t.spending) };
    });
    var max = 1;
    data.forEach(function (d) { max = Math.max(max, d.income, d.spending); });
    var empty = data.every(function (d) { return d.income === 0 && d.spending === 0; });
    return {
      id: 'monthly-trend',
      title: 'Income and spending, last ' + count + ' months',
      subtitle: monthLabel(keys[0]) + ' to ' + monthLabel(keys[keys.length - 1]),
      months: data,
      svg: empty ? emptySvg('No transactions in these months yet.') : trendSvg(data, max, cur),
      alt: 'Line chart of income and spending for ' + data.map(function (d) {
        return d.label + ': income ' + money(d.income, cur) + ', spending ' + money(d.spending, cur);
      }).join('; ') + '.',
      table: {
        columns: ['Month', 'Income', 'Spending', 'Balance'],
        rows: data.map(function (d) { return [monthLabel(d.key), money(d.income, cur), money(d.spending, cur), money(d.balance, cur)]; })
      }
    };
  }

  function niceMax(v) {
    if (!(v > 0)) return 10;
    var exp = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var f = v / exp;
    var nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return nice * exp;
  }

  function trendSvg(data, rawMax, cur) {
    var W = 384, H = 196, padL = 46, padR = 12, padT = 16, padB = 30;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var max = niceMax(rawMax);
    var n = data.length;
    function x(i) { return n <= 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW; }
    function y(v) { return padT + plotH - (clamp(v, 0, max) / max) * plotH; }
    var parts = [], i;
    for (i = 0; i <= 2; i++) {
      var val = (max / 2) * i;
      var yy = y(val);
      parts.push('<line x1="' + padL + '" y1="' + r2(yy) + '" x2="' + (W - padR) + '" y2="' + r2(yy) +
        '" stroke="var(--line, #e6eaef)" stroke-width="1"' + (i === 0 ? '' : ' stroke-dasharray="3 4"') + '/>');
      parts.push('<text x="' + (padL - 6) + '" y="' + r2(yy + 3) + '" text-anchor="end" class="bbc-axis">' +
        esc(max >= 1000 ? compact(val, cur) : Math.round(val)) + '</text>');
    }
    function path(key) {
      return data.map(function (d, idx) { return x(idx) + ',' + r2(y(d[key])); }).join(' ');
    }
    parts.push('<polyline points="' + path('income') + '" fill="none" stroke="' + INCOME_COLOR +
      '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>');
    parts.push('<polyline points="' + path('spending') + '" fill="none" stroke="' + SPEND_COLOR +
      '" stroke-width="2.2" stroke-dasharray="5 4" stroke-linejoin="round" stroke-linecap="round"/>');
    data.forEach(function (d, idx) {
      parts.push('<circle cx="' + r2(x(idx)) + '" cy="' + r2(y(d.income)) + '" r="2.6" fill="' + INCOME_COLOR + '"><title>' +
        esc(d.label + ' income ' + money(d.income, cur)) + '</title></circle>');
      parts.push('<circle cx="' + r2(x(idx)) + '" cy="' + r2(y(d.spending)) + '" r="2.6" fill="' + SPEND_COLOR + '"><title>' +
        esc(d.label + ' spending ' + money(d.spending, cur)) + '</title></circle>');
      parts.push('<text x="' + r2(x(idx)) + '" y="' + (H - 10) + '" text-anchor="middle" class="bbc-axis">' + esc(d.label) + '</text>');
    });
    parts.push('<line x1="' + (padL + 2) + '" y1="8" x2="' + (padL + 16) + '" y2="8" stroke="' + INCOME_COLOR + '" stroke-width="2.2" stroke-linecap="round"/><text x="' + (padL + 20) + '" y="12" class="bbc-axis">income</text>');
    parts.push('<line x1="' + (padL + 86) + '" y1="8" x2="' + (padL + 100) + '" y2="8" stroke="' + SPEND_COLOR + '" stroke-width="2.2" stroke-dasharray="5 4" stroke-linecap="round"/><text x="' + (padL + 104) + '" y="12" class="bbc-axis">spending</text>');
    return '<svg class="bbc-svg" data-testid="chart-monthly-trend" data-chart="monthly-trend" viewBox="0 0 ' + W + ' ' + H +
      '" role="img" aria-label="' + esc('Income and spending trend') + '" preserveAspectRatio="xMidYMid meet">' +
      '<title>Income and spending trend</title>' +
      '<desc>' + esc(data.map(function (d) { return d.label + ': income ' + money(d.income, cur) + ', spending ' + money(d.spending, cur); }).join('; ')) + '</desc>' +
      parts.join('') + '</svg>';
  }

  /* --------------------------------------------------------------- markup */

  var CSS = [
    '.bbc-grid{display:grid;gap:16px}',
    '.bbc-card{background:var(--card,#fff);border:1px solid var(--line,#e3e7ec);border-radius:14px;padding:14px 14px 12px;color:var(--fg,#1b2430)}',
    '.bbc-card h2{font-size:.95rem;margin:0 0 2px;font-weight:650;letter-spacing:.005em}',
    '.bbc-sub{margin:0 0 8px;font-size:.82rem;color:var(--muted,#5d6b7a)}',
    '.bbc-svg{display:block;width:100%;height:auto;max-width:460px;margin:0 auto;overflow:visible}',
    '.bbc-svg text{font-family:inherit}',
    '.bbc-label{font-size:13px;fill:var(--fg,#1b2430)}',
    '.bbc-axis{font-size:12.5px;fill:var(--muted,#5d6b7a)}',
    '.bbc-figure{font-size:14px;fill:var(--fg,#1b2430);font-variant-numeric:tabular-nums}',
    '.bbc-total{font-size:23px;font-weight:700;fill:var(--fg,#1b2430)}',
    '.bbc-cap{font-size:12.5px;fill:var(--muted,#5d6b7a)}',
    '.bbc-legend{list-style:none;margin:10px auto 0;padding:0;display:grid;gap:5px;grid-template-columns:1fr;max-width:520px}',
    '@media(min-width:640px){.bbc-legend{grid-template-columns:1fr 1fr;column-gap:22px}}',
    '.bbc-legend li{display:flex;align-items:center;gap:7px;font-size:.84rem;min-width:0}',
    '.bbc-swatch{width:9px;height:9px;border-radius:2px;flex:0 0 auto}',
    '.bbc-legend .bbc-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.bbc-legend .bbc-amt{margin-left:auto;font-variant-numeric:tabular-nums}',
    '.bbc-legend .bbc-pct{width:3em;text-align:right;color:var(--muted,#5d6b7a);font-variant-numeric:tabular-nums}',
    '.bbc-details{margin-top:10px;font-size:.84rem;color:var(--muted,#5d6b7a)}',
    '.bbc-details summary{cursor:pointer;color:var(--accent,#2f6f6a);font-weight:600}',
    '.bbc-table{width:100%;border-collapse:collapse;margin-top:8px;font-size:.82rem}',
    '.bbc-table caption{text-align:left;padding-bottom:4px;color:var(--muted,#5d6b7a)}',
    '.bbc-table th,.bbc-table td{padding:4px 6px;text-align:right;border-bottom:1px solid var(--line,#eef1f5);font-variant-numeric:tabular-nums}',
    '.bbc-table th:first-child,.bbc-table td:first-child{text-align:left}',
    '.bbc-note{margin:6px 0 0;font-size:.8rem;color:var(--muted,#5d6b7a)}',
    '.bbc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}'
  ].join('');

  function ensureStyle(doc) {
    if (!doc || !doc.getElementById) return;
    if (doc.getElementById('bbc-style')) return;
    var el = doc.createElement('style');
    el.id = 'bbc-style';
    el.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(el);
  }

  function tableHtml(chart) {
    var head = chart.table.columns.map(function (c) { return '<th scope="col">' + esc(c) + '</th>'; }).join('');
    var body = chart.table.rows.map(function (row) {
      return '<tr>' + row.map(function (cell, i) {
        return i === 0 ? '<th scope="row">' + esc(cell) + '</th>' : '<td>' + esc(cell) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    if (!body) body = '<tr><td colspan="' + chart.table.columns.length + '">Nothing recorded for this period.</td></tr>';
    return '<table class="bbc-table"><caption>' + esc(chart.title + ' (' + chart.subtitle + ')') + '</caption>' +
      '<thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
  }

  /* the table is built the first time a reader opens it, so a closed
     disclosure holds no laid-out content for a screen reader or a paint check */
  var tableData = Object.create(null);

  function cardHtml(chart, extra) {
    tableData[chart.id] = chart;
    return '<section class="bbc-card" data-chart-card="' + esc(chart.id) + '">' +
      '<h2>' + esc(chart.title) + '</h2>' +
      '<p class="bbc-sub">' + esc(chart.subtitle) + '</p>' +
      chart.svg +
      (extra || '') +
      '<details class="bbc-details" data-table-for="' + esc(chart.id) + '">' +
      '<summary>Data table<span class="bbc-sr">: ' + esc(chart.title) + '</span></summary>' +
      '<div class="bbc-tablehost"></div></details>' +
      '</section>';
  }

  function fillTable(details) {
    var host = details.querySelector('.bbc-tablehost');
    var chart = tableData[details.getAttribute('data-table-for')];
    if (!host || !chart || host.firstChild) return;
    host.innerHTML = tableHtml(chart);
  }

  function legendHtml(chart, cur) {
    if (!chart.rows || !chart.rows.length) return '';
    return '<ul class="bbc-legend">' + chart.rows.map(function (row) {
      return '<li><span class="bbc-swatch" style="background:' + esc(row.color) + '"></span>' +
        '<span class="bbc-name">' + esc(row.label) + '</span>' +
        '<span class="bbc-amt">' + esc(money(row.value, cur)) + '</span>' +
        '<span class="bbc-pct">' + Math.round(row.share * 100) + '%</span></li>';
    }).join('') + '</ul>';
  }

  function asOpts(arg, state) {
    var o = {};
    if (arg && typeof arg === 'object') {
      if (/^\d{4}-\d{2}$/.test(String(arg.month || ''))) o.month = arg.month;
      if (arg.currency) o.currency = arg.currency;
      if (arg.months) o.months = arg.months;
    }
    if (state && state.settings && /^\d{4}-\d{2}$/.test(String(state.settings.month || ''))) {
      o.month = state.settings.month;
    }
    return o;
  }

  function render(rootEl, state, opts) {
    if (!rootEl) return;
    opts = asOpts(opts, state);
    state = state || getState();
    var doc = rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    ensureStyle(doc);
    var cur = currencyOf(state, opts);
    var spend = spendingByCategory(state, opts);
    var budget = budgetVsActual(state, opts);
    var trend = monthlyTrend(state, opts);
    var overCount = budget.rows.filter(function (r) { return r.over; }).length;
    var budgetNote = budget.rows.length
      ? '<p class="bbc-note">' + (overCount
          ? overCount + ' of ' + budget.rows.length + ' categories over budget this month.'
          : 'All ' + budget.rows.length + ' tracked categories are within budget.') + '</p>'
      : '';
    rootEl.innerHTML = '<div class="bbc-grid">' +
      cardHtml(spend, legendHtml(spend, cur)) +
      cardHtml(budget, budgetNote) +
      cardHtml(trend) +
      '</div>';

    if (!rootEl.__bbcTableWired) {
      rootEl.__bbcTableWired = true;
      rootEl.addEventListener('toggle', function (ev) {
        var d = ev.target;
        if (d && d.tagName === 'DETAILS' && d.open) fillTable(d);
      }, true);
      rootEl.addEventListener('click', function (ev) {
        var s = ev.target && ev.target.closest ? ev.target.closest('.bbc-details > summary') : null;
        if (!s) return;
        var d = s.parentNode;
        if (d && d.tagName === 'DETAILS' && d.open) fillTable(d);
      });
    }
  }

  /* ------------------------------------------------------------ live wiring */

  var STORE_NAMES = ['AHB', 'BudgetApp', 'App', 'app', 'Store', 'store', 'BudgetStore'];

  function coreReaders(c) {
    var holders = [c && c.core, c];
    for (var i = 0; i < holders.length; i++) {
      var h = holders[i];
      if (!h) continue;
      if (typeof h.readState === 'function') return h.readState;
      if (typeof h.getState === 'function') return h.getState;
    }
    return null;
  }

  function getState() {
    var names = STORE_NAMES, i;
    for (i = 0; i < names.length; i++) {
      var c = typeof globalThis !== 'undefined' ? globalThis[names[i]] : null;
      if (!c) continue;
      var read = coreReaders(c);
      if (read) {
        var holder = (c.core && (c.core.readState === read || c.core.getState === read)) ? c.core : c;
        try { var s = read.call(holder); if (s && s.transactions) return s; } catch (e) { /* ignore */ }
      }
      if (c.core && c.core.state && c.core.state.transactions) return c.core.state;
      if (c.state && c.state.transactions) return c.state;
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
    } catch (e) { /* storage blocked */ }
    return { transactions: [], categories: [], budgets: {} };
  }

  function watch(cb) {
    var offs = [];
    var names = STORE_NAMES, seen = [];
    for (var i = 0; i < names.length; i++) {
      var c = typeof globalThis !== 'undefined' ? globalThis[names[i]] : null;
      if (!c) continue;
      var store = (c.core && typeof c.core.subscribe === 'function') ? c.core
        : (typeof c.subscribe === 'function' ? c : null);
      if (!store || seen.indexOf(store) >= 0) continue;
      seen.push(store);
      try {
        var un = store.subscribe(function () { cb(); });
        if (typeof un === 'function') offs.push(un);
      } catch (e) { /* ignore */ }
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
      ['ahb:changed', 'budget:change', 'budget:changed', 'budget:refresh', 'hb:change'].forEach(function (ev) {
        var h = function () { cb(); };
        window.addEventListener(ev, h);
        offs.push(function () { window.removeEventListener(ev, h); });
      });
      var onStorage = function (e) { if (!e || e.key) cb(); };
      window.addEventListener('storage', onStorage);
      offs.push(function () { window.removeEventListener('storage', onStorage); });
    }
    return function () { offs.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); };
  }

  function mount(rootEl, opts) {
    function paint() { render(rootEl, getState(), opts); }
    render(rootEl, getState(), opts);
    var off = watch(paint);
    return { refresh: paint, destroy: off };
  }

  function registerCharts() {
    var app = (typeof globalThis !== 'undefined') ? globalThis.RuledApp : null;
    if (!app || typeof app.register !== 'function') return false;
    if (app.__bbcRegistered) return true;
    app.__bbcRegistered = true;
    try { app.register('ov-chart', { render: render }); } catch (e) { /* shell keeps its own */ }
    return true;
  }

  function autoRegisterCharts() {
    if (registerCharts()) return;
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', registerCharts);
      document.addEventListener('ahb:mount', registerCharts);
    }
  }
  autoRegisterCharts();

  return {
    PALETTE: PALETTE,
    money: money,
    compact: compact,
    monthLabel: monthLabel,
    currentMonth: currentMonth,
    previousMonth: previousMonth,
    amountOf: amountOf,
    typeOf: typeOf,
    monthOf: monthOf,
    monthlyTotals: monthlyTotals,
    budgetFor: budgetFor,
    spendingByCategory: spendingByCategory,
    budgetVsActual: budgetVsActual,
    monthlyTrend: monthlyTrend,
    render: render,
    mount: mount,
    getState: getState,
    esc: esc
  };
});

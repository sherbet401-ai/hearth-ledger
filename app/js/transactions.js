/*!
 * Ledger data layer — transactions.js
 *
 * PUBLIC API (window.Ledger.tx)
 * ---------------------------------------------------------------------------
 * .list(query)          filtered, sorted array of transactions (copies are NOT
 *                       made: do not mutate the rows, use update())
 *                       query = {
 *                         month:       "2026-11"        (ignored when from/to set)
 *                         from, to:    "YYYY-MM-DD"     inclusive
 *                         kind:        "expense" | "income"
 *                         categoryId:  "<id>"
 *                         q:           free text over payee, note and category name
 *                         minCents, maxCents: inclusive amount bounds
 *                         sort:        "date-desc" (default) | "date-asc" | "amount-desc"
 *                                      | "amount-asc" | "payee-asc" | "category-asc"
 *                         limit, offset: numbers
 *                       }
 * .get(id)
 * .add(input)           input = {date, amount | amountCents, kind, categoryId, payee, note}
 *                       -> {ok, transaction} | {ok:false, error, errors[]}
 * .update(id, changes)  same shape as add; unchanged fields are kept
 * .remove(id) -> {ok} | {ok:false, error}
 * .removeMany(ids) -> {ok, removed}
 * .addMany(list) -> {ok, added, errors[]}   all-or-nothing
 * .duplicate(id)        copy with today's date (a convenience for repeat bills)
 * .totals(query)        {incomeCents, expenseCents, netCents, count, savingsRate}
 * .byCategory(query)    [{categoryId, name, color, kind, totalCents, count, share}]
 *                       sorted largest first; sums every row in query, ignoring
 *                       query.categoryId so a category breakdown is never one bar
 * .byDay(query)         [{date, incomeCents, expenseCents}] within query range
 * .byMonth(kind, count) [{month, incomeCents, expenseCents}] oldest first, ending
 *                       with today's month; for trend charts
 * .months()             ["2026-11", ...] newest first, months that hold rows
 * .latestMonth()        newest month with rows, else today's month
 * .reassignCategory(fromId, toId)  bulk move, used by categories.remove()
 * .countByCategory(id)  number of rows on that category
 * .search(q, opts)      sugar for list({q, ...opts})
 * .suggestPayees(prefix, limit)
 *
 * Validation lives in store.js (Ledger.validate.transaction); money is integer
 * cents everywhere. Every mutation commits through Ledger.store and emits one
 * event: tx:add, tx:update, tx:delete, tx:bulk.
 */
(function (global) {
  "use strict";

  var NS = global.Ledger;
  if (!NS || !NS.store) {
    throw new Error("transactions.js needs js/store.js loaded before it.");
  }
  if (NS.tx) { return; }

  var store = NS.store;
  var util = NS.util;
  var SORTS = ["date-desc", "date-asc", "amount-desc", "amount-asc", "payee-asc", "category-asc"];

  function state() { return store.get(); }
  function rows() { return state().transactions; }

  function cats() { return state().categories; }

  function catName(id) {
    var list = cats();
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i].name; } }
    return "";
  }

  function fail(error) {
    return { ok: false, error: error.message, errorDetail: error, errors: [error] };
  }

  function get(id) {
    var list = rows();
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } }
    return null;
  }

  /* ------------------------------------------------------------- filtering */

  function normaliseQuery(query) {
    var q = query && typeof query === "object" ? query : {};
    var out = {
      month: typeof q.month === "string" && /^\d{4}-\d{2}$/.test(q.month) ? q.month : null,
      from: util.isISODate(q.from) ? q.from : null,
      to: util.isISODate(q.to) ? q.to : null,
      kind: q.kind === "income" || q.kind === "expense" ? q.kind : null,
      categoryId: typeof q.categoryId === "string" && q.categoryId ? q.categoryId : null,
      q: util.trim(q.q || "").toLowerCase(),
      tokens: util.trim(q.q || "").toLowerCase().split(/\s+/).filter(function (t) { return t.length > 0; }),
      minCents: typeof q.minCents === "number" && isFinite(q.minCents) ? q.minCents : null,
      maxCents: typeof q.maxCents === "number" && isFinite(q.maxCents) ? q.maxCents : null,
      sort: SORTS.indexOf(q.sort) !== -1 ? q.sort : "date-desc",
      limit: typeof q.limit === "number" && q.limit >= 0 ? Math.floor(q.limit) : null,
      offset: typeof q.offset === "number" && q.offset > 0 ? Math.floor(q.offset) : 0
    };
    if (out.month && !out.from && !out.to) {
      var range = util.monthRange(out.month);
      if (range) { out.from = range.from; out.to = range.to; }
    }
    return out;
  }

  function haystack(t, nameLookup) {
    var name = nameLookup[t.categoryId] || "";
    return (t.payee + " " + t.note + " " + name).toLowerCase();
  }

  function matches(t, q, nameLookup) {
    if (!t) { return false; }
    if (q.from && t.date < q.from) { return false; }
    if (q.to && t.date > q.to) { return false; }
    if (q.kind && t.kind !== q.kind) { return false; }
    if (q.categoryId && t.categoryId !== q.categoryId) { return false; }
    if (q.minCents !== null && t.amountCents < q.minCents) { return false; }
    if (q.maxCents !== null && t.amountCents > q.maxCents) { return false; }
    if (q.tokens.length) {
      var hay = haystack(t, nameLookup);
      for (var i = 0; i < q.tokens.length; i++) {
        if (hay.indexOf(q.tokens[i]) === -1) { return false; }
      }
    }
    return true;
  }

  function nameLookup() {
    var map = Object.create(null);
    var list = cats();
    for (var i = 0; i < list.length; i++) { map[list[i].id] = list[i].name; }
    return map;
  }

  function compareText(a, b) { return a === b ? 0 : (a < b ? -1 : 1); }

  function compare(a, b, sort) {
    var descending = sort === "date-desc" || sort === "amount-desc";
    var result = 0;
    if (sort === "amount-desc" || sort === "amount-asc") {
      result = a.amountCents === b.amountCents ? 0 : (a.amountCents < b.amountCents ? -1 : 1);
    } else if (sort === "payee-asc") {
      result = compareText(String(a.payee).toLowerCase(), String(b.payee).toLowerCase());
    } else if (sort === "category-asc") {
      result = compareText(catName(a.categoryId).toLowerCase(), catName(b.categoryId).toLowerCase());
    } else {
      result = compareText(String(a.date), String(b.date));
    }
    if (descending) { result = -result; }
    if (result !== 0) { return result; }
    var tie = compareText(String(a.createdAt || ""), String(b.createdAt || ""));
    if (descending) { tie = -tie; }
    if (tie !== 0) { return tie; }
    /* the id tiebreaker is always ascending so a sort is a total order */
    return compareText(String(a.id), String(b.id));
  }

  function list(query) {
    var q = normaliseQuery(query);
    var lookup = nameLookup();
    var all = rows();
    var out = [];
    for (var i = 0; i < all.length; i++) {
      if (matches(all[i], q, lookup)) { out.push(all[i]); }
    }
    out.sort(function (a, b) { return compare(a, b, q.sort); });
    if (q.offset) { out = out.slice(q.offset); }
    if (q.limit !== null) { out = out.slice(0, q.limit); }
    return out;
  }

  function search(text, opts) {
    var q = {};
    var keys = opts ? Object.keys(opts) : [];
    for (var i = 0; i < keys.length; i++) { q[keys[i]] = opts[keys[i]]; }
    q.q = text;
    return list(q);
  }

  /* ---------------------------------------------------------------- writes */

  function add(input) {
    var all = rows();
    if (all.length >= store.LIMITS.transactions) {
      return fail({ code: "too-many-transactions", message: "This app holds " + store.LIMITS.transactions + " transactions; delete some before adding more." });
    }
    var r = NS.validate.transaction(input, { categories: cats(), id: null });
    if (!r.ok) { return { ok: false, error: r.errors[0].message, errors: r.errors }; }
    all.push(r.value);
    var saved = store.commit("tx:add");
    NS.emit("tx:add", { transaction: r.value, saved: saved });
    return { ok: true, transaction: r.value, error: null, saveError: saved.error };
  }

  function update(id, changes) {
    var current = get(id);
    if (!current) { return fail({ code: "not-found", message: "That transaction no longer exists." }); }
    var merged = util.clone(current);
    var keys = changes ? Object.keys(changes) : [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === "id" || k === "createdAt") { continue; }
      merged[k] = changes[k];
    }
    if (changes && changes.amount !== undefined && changes.amountCents === undefined) {
      delete merged.amountCents;
    }
    var r = NS.validate.transaction(merged, { categories: cats(), id: id });
    if (!r.ok) { return { ok: false, error: r.errors[0].message, errors: r.errors }; }
    var before = util.clone(current);
    var value = r.value;
    value.createdAt = current.createdAt;
    value.updatedAt = new Date().toISOString();
    var extraKeys = Object.keys(current);
    for (var j = 0; j < extraKeys.length; j++) {
      if (!(extraKeys[j] in value)) { value[extraKeys[j]] = current[extraKeys[j]]; }
    }
    var all = rows();
    for (var n = 0; n < all.length; n++) { if (all[n].id === id) { all[n] = value; break; } }
    var saved = store.commit("tx:update");
    NS.emit("tx:update", { transaction: value, before: before, saved: saved });
    return { ok: true, transaction: value, error: null, saveError: saved.error };
  }

  function remove(id) {
    var all = rows();
    for (var i = 0; i < all.length; i++) {
      if (all[i].id !== id) { continue; }
      var gone = all.splice(i, 1)[0];
      var saved = store.commit("tx:delete");
      NS.emit("tx:delete", { id: id, transaction: gone, saved: saved });
      return { ok: true, error: null, saveError: saved.error };
    }
    return fail({ code: "not-found", message: "That transaction no longer exists." });
  }

  function removeMany(ids) {
    if (!util.isArray(ids)) { return fail({ code: "bad-ids", message: "removeMany() needs a list of ids." }); }
    var wanted = Object.create(null);
    for (var i = 0; i < ids.length; i++) { wanted[ids[i]] = true; }
    var all = rows();
    var kept = [];
    var removed = [];
    for (var n = 0; n < all.length; n++) {
      if (wanted[all[n].id]) { removed.push(all[n].id); } else { kept.push(all[n]); }
    }
    if (!removed.length) { return { ok: true, removed: 0, error: null }; }
    for (var k = all.length - 1; k >= 0; k--) { if (wanted[all[k].id]) { all.splice(k, 1); } }
    var saved = store.commit("tx:bulk");
    NS.emit("tx:bulk", { action: "delete", ids: removed, saved: saved });
    return { ok: true, removed: removed.length, error: null, saveError: saved.error };
  }

  function addMany(items) {
    if (!util.isArray(items)) { return fail({ code: "bad-list", message: "addMany() needs a list." }); }
    var all = rows();
    if (all.length + items.length > store.LIMITS.transactions) {
      return fail({ code: "too-many-transactions", message: "That would go past the " + store.LIMITS.transactions + " transactions this app holds." });
    }
    var clean = [];
    var errors = [];
    for (var i = 0; i < items.length; i++) {
      var r = NS.validate.transaction(items[i], { categories: cats(), id: null });
      if (!r.ok) {
        for (var e = 0; e < r.errors.length; e++) {
          errors.push({ index: i, field: r.errors[e].field, code: r.errors[e].code, message: "row " + (i + 1) + ": " + r.errors[e].message });
        }
        if (errors.length > 25) { break; }
        continue;
      }
      clean.push(r.value);
    }
    if (errors.length) {
      return { ok: false, error: errors[0].message, errors: errors, added: 0 };
    }
    for (var n = 0; n < clean.length; n++) { all.push(clean[n]); }
    var saved = store.commit("tx:bulk");
    NS.emit("tx:bulk", { action: "add", count: clean.length, saved: saved });
    return { ok: true, added: clean.length, errors: [], error: null, saveError: saved.error };
  }

  function duplicate(id) {
    var src = get(id);
    if (!src) { return fail({ code: "not-found", message: "That transaction no longer exists." }); }
    return add({
      date: util.today(),
      amountCents: src.amountCents,
      kind: src.kind,
      categoryId: src.categoryId,
      payee: src.payee,
      note: src.note
    });
  }

  function reassignCategory(fromId, toId) {
    var target = null;
    var list = cats();
    for (var i = 0; i < list.length; i++) { if (list[i].id === toId) { target = list[i]; break; } }
    if (!target) { return fail({ code: "unknown-category", message: "That category no longer exists." }); }
    var all = rows();
    var moved = 0;
    for (var n = 0; n < all.length; n++) {
      if (all[n].categoryId === fromId) {
        all[n].categoryId = toId;
        all[n].updatedAt = new Date().toISOString();
        moved += 1;
      }
    }
    if (moved) {
      var saved = store.commit("tx:bulk");
      NS.emit("tx:bulk", { action: "reassign", from: fromId, to: toId, count: moved, saved: saved });
      return { ok: true, moved: moved, saveError: saved.error };
    }
    return { ok: true, moved: 0 };
  }

  /* ------------------------------------------------------------ aggregates */

  function totals(query) {
    var q = normaliseQuery(query);
    var lookup = nameLookup();
    var all = rows();
    var income = 0, expense = 0, count = 0;
    for (var i = 0; i < all.length; i++) {
      var t = all[i];
      if (!matches(t, q, lookup)) { continue; }
      count += 1;
      if (t.kind === "income") { income += t.amountCents; } else { expense += t.amountCents; }
    }
    var net = income - expense;
    return {
      incomeCents: income,
      expenseCents: expense,
      netCents: net,
      count: count,
      savingsRate: income > 0 ? Math.round((net / income) * 1000) / 10 : null
    };
  }

  function byCategory(query) {
    var q = normaliseQuery(query);
    q.categoryId = null;
    var lookup = nameLookup();
    var all = rows();
    var byId = Object.create(null);
    var list2 = cats();
    var meta = Object.create(null);
    for (var m = 0; m < list2.length; m++) { meta[list2[m].id] = list2[m]; }
    var total = 0;
    for (var i = 0; i < all.length; i++) {
      var t = all[i];
      if (!matches(t, q, lookup)) { continue; }
      var key = t.categoryId || "none";
      if (!byId[key]) {
        var cat = meta[key];
        byId[key] = {
          categoryId: key,
          name: cat ? cat.name : "Uncategorized",
          color: cat ? cat.color : "#9ca3af",
          kind: t.kind,
          totalCents: 0,
          count: 0
        };
      }
      byId[key].totalCents += t.amountCents;
      byId[key].count += 1;
      total += t.amountCents;
    }
    var out = Object.keys(byId).map(function (k) { return byId[k]; });
    out.sort(function (a, b) {
      if (a.totalCents !== b.totalCents) { return b.totalCents - a.totalCents; }
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });
    for (var n = 0; n < out.length; n++) {
      out[n].share = total > 0 ? Math.round((out[n].totalCents / total) * 1000) / 10 : 0;
    }
    return out;
  }

  function byDay(query) {
    var q = normaliseQuery(query);
    if (!q.from || !q.to) {
      var month = q.month || util.monthOf(util.today());
      var range = util.monthRange(month);
      if (range) { q.from = q.from || range.from; q.to = q.to || range.to; }
    }
    if (!q.from || !q.to) { return []; }
    var lookup = nameLookup();
    var all = rows();
    var map = Object.create(null);
    for (var i = 0; i < all.length; i++) {
      var t = all[i];
      if (!matches(t, q, lookup)) { continue; }
      if (!map[t.date]) { map[t.date] = { date: t.date, incomeCents: 0, expenseCents: 0 }; }
      if (t.kind === "income") { map[t.date].incomeCents += t.amountCents; } else { map[t.date].expenseCents += t.amountCents; }
    }
    return Object.keys(map).sort().map(function (d) { return map[d]; });
  }

  function byMonth(kind, count) {
    var months = Math.max(1, Math.min(24, typeof count === "number" ? Math.floor(count) : 6));
    var end = util.monthOf(util.today());
    var out = [];
    for (var i = months - 1; i >= 0; i--) {
      var month = util.shiftMonth(end, -i);
      var t = totals({ month: month });
      out.push({ month: month, incomeCents: t.incomeCents, expenseCents: t.expenseCents });
    }
    return out;
  }

  function months() {
    var seen = Object.create(null);
    var all = rows();
    for (var i = 0; i < all.length; i++) { seen[all[i].date.slice(0, 7)] = true; }
    return Object.keys(seen).sort().reverse();
  }

  function latestMonth() {
    var m = months();
    return m.length ? m[0] : util.monthOf(util.today());
  }

  function countByCategory(id) {
    var all = rows();
    var n = 0;
    for (var i = 0; i < all.length; i++) { if (all[i].categoryId === id) { n += 1; } }
    return n;
  }

  function suggestPayees(prefix, limit) {
    var p = util.trim(prefix).toLowerCase();
    var max = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 8;
    var seen = Object.create(null);
    var counts = [];
    var all = rows();
    for (var i = 0; i < all.length; i++) {
      var name = all[i].payee;
      if (!name) { continue; }
      if (p && name.toLowerCase().indexOf(p) === -1) { continue; }
      seen[name] = (seen[name] || 0) + 1;
    }
    var keys = Object.keys(seen);
    keys.sort(function (a, b) {
      if (seen[a] !== seen[b]) { return seen[b] - seen[a]; }
      return a.toLowerCase() < b.toLowerCase() ? -1 : 1;
    });
    for (var n = 0; n < keys.length && n < max; n++) { counts.push({ payee: keys[n], count: seen[keys[n]] }); }
    return counts;
  }

  function amountRange(query) {
    var q = normaliseQuery(query);
    var lookup = nameLookup();
    var all = rows();
    var min = null, max = null;
    for (var i = 0; i < all.length; i++) {
      if (!matches(all[i], q, lookup)) { continue; }
      if (min === null || all[i].amountCents < min) { min = all[i].amountCents; }
      if (max === null || all[i].amountCents > max) { max = all[i].amountCents; }
    }
    return { minCents: min, maxCents: max };
  }

  NS.tx = {
    SORTS: SORTS,
    list: list,
    get: get,
    add: add,
    update: update,
    remove: remove,
    removeMany: removeMany,
    addMany: addMany,
    duplicate: duplicate,
    reassignCategory: reassignCategory,
    totals: totals,
    byCategory: byCategory,
    byDay: byDay,
    byMonth: byMonth,
    months: months,
    latestMonth: latestMonth,
    countByCategory: countByCategory,
    suggestPayees: suggestPayees,
    amountRange: amountRange,
    search: search,
    catName: catName,
    /* aliases, so a call that reads naturally works too */
    all: function (query) { return list(query); },
    create: function (input) { return add(input); },
    edit: function (id, changes) { return update(id, changes); },
    delete: function (id) { return remove(id); }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);

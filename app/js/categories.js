/*!
 * Ledger data layer — categories.js
 *
 * PUBLIC API (window.Ledger.cats)
 * ---------------------------------------------------------------------------
 * .DEFAULTS                       seed categories: [{name, kind, color}]
 * .list({kind, includeArchived}) default order: by `order` then name
 * .all()                          every category, archived included
 * .get(id)                        category or null
 * .byName(name, kind)             case-insensitive lookup, or null
 * .add({name, kind, color})       -> {ok, category} | {ok:false, error, errors}
 * .update(id, {name, color})      rename and/or recolour -> {ok, category}
 * .setOrder(id, order)
 * .archive(id) / .restore(id)     archived categories stay on old transactions
 * .remove(id, {reassignTo})       delete; refuses while transactions or budgets use it
 *                                 unless reassignTo names another category of the same kind
 * .ensureDefaults()               add any missing seed category (does not duplicate)
 * .fallback(kind)                 the "Uncategorized" income or expense category
 * .counts()                       {expense, income, archived}
 * .nextColor(kind)                a palette colour not yet used, for new-category forms
 *
 * System categories (system:true, the two Uncategorized ones) cannot be renamed,
 * archived or deleted. Every mutation commits through Ledger.store and emits one
 * event: cat:add, cat:update, cat:delete (or cat:archive / cat:restore).
 */
(function (global) {
  "use strict";

  var NS = global.Ledger;
  if (!NS || !NS.store) {
    throw new Error("categories.js needs js/store.js loaded before it.");
  }
  if (NS.cats) { return; }

  var store = NS.store;
  var util = NS.util;
  var PALETTE = ["#7c5cff", "#2f9e8f", "#d97757", "#3b7dd8", "#c94f7c", "#8a9a2b",
    "#a05ac2", "#e0a02f", "#4a8f5d", "#c2554a", "#5b6ba8", "#9c7b5a"];

  var DEFAULTS = [
    { name: "Uncategorized", kind: "expense", color: "#9ca3af", system: true, fixedId: "cat_uncat_expense" },
    { name: "Uncategorized", kind: "income", color: "#9ca3af", system: true, fixedId: "cat_uncat_income" },
    { name: "Housing", kind: "expense", color: "#7c5cff" },
    { name: "Groceries", kind: "expense", color: "#2f9e8f" },
    { name: "Utilities", kind: "expense", color: "#3b7dd8", fixedId: "cat-utilities" },
    { name: "Transport", kind: "expense", color: "#5b6ba8" },
    { name: "Eating out", kind: "expense", color: "#d97757" },
    { name: "Health", kind: "expense", color: "#c94f7c" },
    { name: "Kids and school", kind: "expense", color: "#a05ac2" },
    { name: "Subscriptions", kind: "expense", color: "#8a9a2b" },
    { name: "Home and garden", kind: "expense", color: "#4a8f5d" },
    { name: "Pets", kind: "expense", color: "#9c7b5a" },
    { name: "Gifts and giving", kind: "expense", color: "#c2554a" },
    { name: "Other spending", kind: "expense", color: "#e0a02f", fixedId: "cat-other" },
    { name: "Salary", kind: "income", color: "#2f9e8f" },
    { name: "Freelance", kind: "income", color: "#4a8f5d" },
    { name: "Benefits", kind: "income", color: "#3b7dd8" },
    { name: "Refunds", kind: "income", color: "#8a9a2b" },
    { name: "Other income", kind: "income", color: "#9c7b5a", fixedId: "cat-income" }
  ];

  function state() { return store.get(); }
  function allRaw() { return state().categories; }

  function byId(id) {
    if (typeof id !== "string" || !id) { return null; }
    var list = allRaw();
    for (var i = 0; i < list.length; i++) { if (list[i] && list[i].id === id) { return list[i]; } }
    return null;
  }

  function sortCats(list) {
    return list.slice().sort(function (a, b) {
      if (a.kind !== b.kind) { return a.kind === "income" ? 1 : -1; }
      var ao = typeof a.order === "number" ? a.order : 0;
      var bo = typeof b.order === "number" ? b.order : 0;
      if (ao !== bo) { return ao - bo; }
      var an = String(a.name || "").toLowerCase();
      var bn = String(b.name || "").toLowerCase();
      if (an !== bn) { return an < bn ? -1 : 1; }
      return String(a.id) < String(b.id) ? -1 : (String(a.id) > String(b.id) ? 1 : 0);
    });
  }

  function list(opts) {
    opts = opts || {};
    var out = [];
    var raw = allRaw();
    for (var i = 0; i < raw.length; i++) {
      var c = raw[i];
      if (!c) { continue; }
      if (opts.kind && c.kind !== opts.kind) { continue; }
      if (!opts.includeArchived && c.archived) { continue; }
      out.push(c);
    }
    return sortCats(out);
  }

  function byName(name, kind) {
    var wanted = util.trim(name).toLowerCase();
    if (!wanted) { return null; }
    var raw = allRaw();
    for (var i = 0; i < raw.length; i++) {
      var c = raw[i];
      if (!c) { continue; }
      if (kind && c.kind !== kind) { continue; }
      if (util.trim(c.name).toLowerCase() === wanted) { return c; }
    }
    return null;
  }

  function fail(error) {
    return { ok: false, error: error.message, errorDetail: error, errors: [error] };
  }

  function add(input) {
    var raw = allRaw();
    if (raw.length >= store.LIMITS.categories) {
      return fail({ code: "too-many-categories", message: "You already have " + raw.length + " categories, the most this app holds." });
    }
    var r = NS.validate.category(input, { items: raw, id: null });
    if (!r.ok) {
      return { ok: false, error: r.errors[0].message, errors: r.errors };
    }
    r.value.order = maxOrder(r.value.kind) + 1;
    raw.push(r.value);
    var saved = store.commit("cat:add");
    NS.emit("cat:add", { category: r.value, saved: saved });
    return { ok: true, category: r.value, error: null, saveError: saved.error };
  }

  function update(id, changes) {
    var cat = byId(id);
    if (!cat) { return fail({ code: "not-found", message: "That category no longer exists." }); }
    if (cat.system) {
      var touchesName = changes && (changes.name !== undefined || changes.kind !== undefined);
      if (touchesName) {
        return fail({ code: "system-category", message: cat.name + " is a built-in category and cannot be renamed." });
      }
    }
    var merged = util.clone(cat);
    var keys = changes ? Object.keys(changes) : [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === "id" || k === "system" || k === "createdAt" || k === "order") { continue; }
      merged[k] = changes[k];
    }
    if (changes && changes.kind !== undefined && changes.kind !== cat.kind) {
      var used = NS.tx && NS.tx.countByCategory ? NS.tx.countByCategory(id) : 0;
      if (used > 0) {
        return fail({ code: "kind-in-use", message: cat.name + " is used by " + used + " transactions, so its kind cannot change." });
      }
    }
    var r = NS.validate.category(merged, { items: allRaw(), id: id });
    if (!r.ok) {
      return { ok: false, error: r.errors[0].message, errors: r.errors };
    }
    var before = util.clone(cat);
    var value = r.value;
    value.createdAt = cat.createdAt;
    value.order = cat.order;
    value.updatedAt = new Date().toISOString();
    var keys2 = Object.keys(cat);
    for (var j = 0; j < keys2.length; j++) { if (!(keys2[j] in value)) { value[keys2[j]] = cat[keys2[j]]; } }
    var list2 = allRaw();
    for (var n = 0; n < list2.length; n++) { if (list2[n].id === id) { list2[n] = value; break; } }
    var saved = store.commit("cat:update");
    NS.emit("cat:update", { category: value, before: before, saved: saved });
    return { ok: true, category: value, error: null, saveError: saved.error };
  }

  function setArchived(id, archived) {
    var cat = byId(id);
    if (!cat) { return fail({ code: "not-found", message: "That category no longer exists." }); }
    if (cat.system) { return fail({ code: "system-category", message: cat.name + " is a built-in category and stays available." }); }
    if (!!cat.archived === !!archived) { return { ok: true, category: cat, unchanged: true }; }
    cat.archived = !!archived;
    cat.updatedAt = new Date().toISOString();
    var saved = store.commit(archived ? "cat:archive" : "cat:restore");
    NS.emit(archived ? "cat:archive" : "cat:restore", { category: cat, saved: saved });
    return { ok: true, category: cat, error: null, saveError: saved.error };
  }

  function archive(id) { return setArchived(id, true); }
  function restore(id) { return setArchived(id, false); }

  function setOrder(id, order) {
    var cat = byId(id);
    if (!cat) { return fail({ code: "not-found", message: "That category no longer exists." }); }
    if (typeof order !== "number" || !isFinite(order)) {
      return fail({ code: "bad-order", message: "Order must be a number." });
    }
    cat.order = order;
    cat.updatedAt = new Date().toISOString();
    var saved = store.commit("cat:update");
    NS.emit("cat:update", { category: cat, saved: saved });
    return { ok: true, category: cat, error: null };
  }

  function remove(id, opts) {
    opts = opts || {};
    var cat = byId(id);
    if (!cat) { return fail({ code: "not-found", message: "That category no longer exists." }); }
    if (cat.system) { return fail({ code: "system-category", message: cat.name + " is a built-in category and cannot be deleted. Archive it instead." }); }

    var txCount = NS.tx && NS.tx.countByCategory ? NS.tx.countByCategory(id) : 0;
    var budgetCount = countBudgets(id);
    var target = null;
    if (opts.reassignTo) {
      target = byId(opts.reassignTo);
      if (!target || target.id === id) {
        return fail({ code: "bad-reassign", message: "Pick another category to move these rows to." });
      }
      if (target.kind !== cat.kind) {
        return fail({ code: "kind-mismatch", message: target.name + " is an " + target.kind + " category." });
      }
    }
    if (!target && (txCount > 0 || budgetCount > 0)) {
      return fail({
        code: "category-in-use",
        message: cat.name + " is still used by " + txCount + " transactions and " + budgetCount + " budgets. Pick a category to move them to, or archive it instead.",
        usage: { transactions: txCount, budgets: budgetCount }
      });
    }

    if (target && txCount > 0) {
      var txs = state().transactions;
      for (var i = 0; i < txs.length; i++) {
        if (txs[i].categoryId === id) {
          txs[i].categoryId = target.id;
          txs[i].updatedAt = new Date().toISOString();
        }
      }
    }
    if (target && budgetCount > 0) { moveBudgets(id, target.id); }

    var raw = allRaw();
    for (var n = 0; n < raw.length; n++) {
      if (raw[n].id === id) { raw.splice(n, 1); break; }
    }
    var saved = store.commit("cat:delete");
    NS.emit("cat:delete", { id: id, category: cat, reassignedTo: target ? target.id : null, moved: txCount, saved: saved });
    return { ok: true, error: null, reassignedTo: target ? target.id : null, moved: txCount, saveError: saved.error };
  }

  function countBudgets(id) {
    var data = state();
    var budgets = data.budgets;
    if (!util.isObj(budgets)) { return 0; }
    var n = 0;
    var months = Object.keys(budgets);
    for (var i = 0; i < months.length; i++) {
      var m = budgets[months[i]];
      if (util.isObj(m) && Object.prototype.hasOwnProperty.call(m, id)) { n += 1; }
    }
    return n;
  }

  function moveBudgets(fromId, toId) {
    var budgets = state().budgets;
    if (!util.isObj(budgets)) { return; }
    var months = Object.keys(budgets);
    for (var i = 0; i < months.length; i++) {
      var m = budgets[months[i]];
      if (!util.isObj(m) || !Object.prototype.hasOwnProperty.call(m, fromId)) { continue; }
      var amount = m[fromId];
      delete m[fromId];
      if (typeof amount === "number" && isFinite(amount)) {
        m[toId] = (typeof m[toId] === "number" ? m[toId] : 0) + amount;
      }
      if (NS.budgets && typeof NS.budgets.onCategoryRemoved === "function") {
        try { NS.budgets.onCategoryRemoved(months[i], fromId, toId); } catch (e) {}
      }
    }
  }

  function maxOrder(kind) {
    var raw = allRaw();
    var max = 0;
    for (var i = 0; i < raw.length; i++) {
      if (raw[i].kind === kind && typeof raw[i].order === "number" && raw[i].order > max) { max = raw[i].order; }
    }
    return max;
  }

  function ensureDefaults() {
    var raw = allRaw();
    var added = [];
    if (raw.length > 0) { return { ok: true, added: added, created: 0 }; }
    for (var i = 0; i < DEFAULTS.length; i++) {
      var d = DEFAULTS[i];
      var r = NS.validate.category({
        id: d.fixedId || undefined,
        name: d.name,
        kind: d.kind,
        color: d.color,
        system: !!d.system,
        order: i
      }, { items: raw, id: d.fixedId || null });
      if (!r.ok) { continue; }
      raw.push(r.value);
      added.push(r.value);
    }
    if (added.length) { store.commit("cat:seed"); }
    return { ok: true, added: added, created: added.length };
  }

  function ensureSystem() {
    var made = [];
    for (var i = 0; i < DEFAULTS.length; i++) {
      var d = DEFAULTS[i];
      if (!d.system) { continue; }
      if (byId(d.fixedId)) { continue; }
      var r = NS.validate.category({
        id: d.fixedId, name: d.name, kind: d.kind, color: d.color, system: true, order: i
      }, { items: allRaw(), id: d.fixedId });
      if (r.ok) {
        allRaw().push(r.value);
        made.push(r.value);
      }
    }
    if (made.length) { store.commit("cat:seed"); }
    return made;
  }

  function fallback(kind) {
    var want = kind === "income" ? "income" : "expense";
    var id = want === "income" ? "cat_uncat_income" : "cat_uncat_expense";
    var found = byId(id);
    if (found) { return found; }
    var named = byName("Uncategorized", want);
    if (named) { return named; }
    ensureSystem();
    return byId(id) || byName("Uncategorized", want);
  }

  function counts() {
    var raw = allRaw();
    var out = { expense: 0, income: 0, archived: 0, total: raw.length };
    for (var i = 0; i < raw.length; i++) {
      if (raw[i].archived) { out.archived += 1; continue; }
      if (raw[i].kind === "income") { out.income += 1; } else { out.expense += 1; }
    }
    return out;
  }

  function nextColor(kind) {
    var used = Object.create(null);
    var raw = allRaw();
    for (var i = 0; i < raw.length; i++) { used[raw[i].color] = true; }
    var offset = kind === "income" ? 4 : 0;
    for (var n = 0; n < PALETTE.length; n++) {
      var c = PALETTE[(n + offset) % PALETTE.length];
      if (!used[c]) { return c; }
    }
    return PALETTE[offset % PALETTE.length];
  }

  function nameMap() {
    var map = Object.create(null);
    var raw = allRaw();
    for (var i = 0; i < raw.length; i++) { map[raw[i].id] = raw[i]; }
    return map;
  }


  /* ------------------------------------------------------------------- UI
   * A category manager, mounted into whatever slot the page offers:
   *   [data-mount="category-manager"], #category-manager, [data-category-manager],
   *   else the budget view's body ([data-view="budgets"] .view-body).
   * It is optional: the data API above works with no DOM at all.
   * While there is work in one group, both groups (expense and income) still
   * show, so a new category is always a couple of clicks away.
   * Test hooks: [data-testid=btn-add-category], [data-testid=form-category],
   * input[name=category-name], [data-testid=btn-save-category],
   * [data-testid=category-row][data-id], [data-testid=btn-edit-category],
   * [data-testid=btn-delete-category].
   */

  var CSS = [
    ".catm{padding:16px 18px 18px}",
    ".catm-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 4px}",
    ".catm-head h2{font:inherit;font-size:15px;font-weight:700;margin:0;letter-spacing:.01em}",
    ".catm-sub{margin:0 0 12px;font-size:12.5px;color:#6b7280;color:var(--muted,#6b7280)}",
    ".catm-groups{display:grid;gap:14px}",
    ".catm-group>h3{font:inherit;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b7280;color:var(--muted,#6b7280);margin:0 0 6px}",
    ".catm-rows{list-style:none;margin:0;padding:0;display:grid;gap:4px}",
    ".catm-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:7px 8px;border:1px solid #e5e7eb;border:1px solid var(--line,#e5e7eb);border-radius:10px;background:#fff;background:var(--surface,#fff)}",
    ".catm-row[data-archived=true]{opacity:.55}",
    ".catm-dot{width:11px;height:11px;border-radius:50%;flex:0 0 auto;box-shadow:0 0 0 1px rgba(0,0,0,.12) inset}",
    ".catm-name{min-width:0;overflow-wrap:anywhere;font-size:14px}",
    ".catm-use{font-size:12px;color:#6b7280;color:var(--muted,#6b7280);white-space:nowrap}",
    ".catm-acts{display:flex;gap:5px;flex-wrap:wrap}",
    ".catm-btn{font:inherit;font-size:12.5px;line-height:1;padding:6px 9px;border-radius:8px;border:1px solid #d7dbe0;border:1px solid var(--line,#d7dbe0);background:#fff;color:inherit;cursor:pointer}",
    ".catm-btn:hover{border-color:#b9c2cb}",
    ".catm-btn[data-variant=primary]{background:#1f6b52;background:var(--accent,#1f6b52);border-color:transparent;color:#fff;font-weight:600}",
    ".catm-btn[data-variant=danger]{color:#a4262c}",
    ".catm-form{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin:10px 0 0;padding:10px;border:1px dashed #d7dbe0;border:1px dashed var(--line,#d7dbe0);border-radius:10px}",
    ".catm-field{display:grid;gap:4px;font-size:12px;color:#4b5563;color:var(--muted,#4b5563)}",
    ".catm-field input,.catm-field select{font:inherit;font-size:14px;padding:7px 8px;border-radius:8px;border:1px solid #d7dbe0;border:1px solid var(--line,#d7dbe0);background:#fff;color:inherit;min-width:9rem}",
    ".catm-field input[type=color]{min-width:3rem;padding:2px;height:34px}",
    ".catm-error{margin:6px 0 0;font-size:12.5px;color:#a4262c;color:var(--danger,#a4262c)}",
    ".catm-hint{margin:8px 0 0;font-size:12px;color:#6b7280;color:var(--muted,#6b7280)}",
    "@media (max-width:520px){.catm-row{grid-template-columns:auto minmax(0,1fr)}.catm-acts{grid-column:1/-1;justify-content:flex-end}.catm{padding:14px}}"
  ].join("");

  var uiState = { editingId: null, open: false, error: "", reassign: "" };

  function doc() {
    if (typeof document === "undefined" || !document) { return null; }
    if (typeof document.createElement !== "function" || typeof document.querySelector !== "function") { return null; }
    return document;
  }

  function later(fn) {
    if (typeof global.setTimeout === "function") { global.setTimeout(fn, 0); } else { fn(); }
  }

  function esc(value) { return NS.util.escapeHTML(value); }

  function ensureCss() {
    var d = doc();
    if (!d || d.getElementById("ledger-catm-css")) { return; }
    var style = d.createElement("style");
    style.id = "ledger-catm-css";
    style.appendChild(d.createTextNode(CSS));
    (d.head || d.documentElement).appendChild(style);
  }

  function host() {
    var d = doc();
    if (!d) { return null; }
    return d.querySelector('[data-mount="category-manager"], #category-manager, [data-category-manager]') ||
      d.querySelector('[data-view="budgets"] .view-body') ||
      null;
  }

  function usageOf(id) {
    return NS.tx && NS.tx.countByCategory ? NS.tx.countByCategory(id) : 0;
  }

  function groupHtml(kind) {
    var list = NS.cats.list({ kind: kind, includeArchived: true });
    var rows = list.map(function (cat) {
      var used = usageOf(cat.id);
      var actions = [];
      if (!cat.system) {
        actions.push('<button type="button" class="catm-btn" data-testid="btn-edit-category" data-action="edit" data-id="' + esc(cat.id) + '">Edit</button>');
        actions.push('<button type="button" class="catm-btn" data-action="' + (cat.archived ? "restore" : "archive") + '" data-id="' + esc(cat.id) + '">' + (cat.archived ? "Restore" : "Archive") + '</button>');
        actions.push('<button type="button" class="catm-btn" data-variant="danger" data-testid="btn-delete-category" data-action="delete" data-id="' + esc(cat.id) + '">Delete</button>');
      }
      return '<li class="catm-row" data-testid="category-row" data-id="' + esc(cat.id) + '" data-archived="' + (cat.archived ? "true" : "false") + '">' +
        '<span class="catm-dot" style="background:' + esc(cat.color) + '" aria-hidden="true"></span>' +
        '<span class="catm-name">' + esc(cat.name) + (cat.archived ? ' <span class="catm-use">archived</span>' : "") + '</span>' +
        '<span class="catm-use">' + (used ? used + (used === 1 ? " entry" : " entries") : "unused") + '</span>' +
        '<span class="catm-acts">' + actions.join("") + '</span>' +
        '</li>';
    });
    if (!list.length) {
      rows.push('<li class="catm-row" data-archived="false"><span class="catm-dot" aria-hidden="true"></span><span class="catm-name">Nothing here yet</span><span class="catm-use">' +
        '<button type="button" class="catm-btn" data-action="seed">Add the starter categories</button></span></li>');
    }
    return '<section class="catm-group"><h3>' + (kind === "income" ? "Income categories" : "Spending categories") + '</h3><ul class="catm-rows">' + rows.join("") + '</ul></section>';
  }

  function formHtml() {
    var editing = uiState.editingId ? NS.cats.get(uiState.editingId) : null;
    var kind = editing ? editing.kind : (uiState.kind || "expense");
    var name = editing ? editing.name : "";
    var color = editing ? editing.color : NS.cats.nextColor(kind);
    var options = NS.cats.list({ kind: kind, includeArchived: true }).filter(function (cat) {
      return !editing || cat.id !== editing.id;
    }).map(function (cat) {
      return '<option value="' + esc(cat.id) + '"' + (uiState.reassign === cat.id ? " selected" : "") + '>' + esc(cat.name) + '</option>';
    }).join("");
    return '<form class="catm-form" data-testid="form-category" novalidate>' +
      '<label class="catm-field"><span>Name</span><input name="category-name" type="text" maxlength="40" autocomplete="off" value="' + esc(name) + '" aria-describedby="catm-error"></label>' +
      '<label class="catm-field"><span>Kind</span><select name="category-kind"><option value="expense"' + (kind === "expense" ? " selected" : "") + '>Spending</option><option value="income"' + (kind === "income" ? " selected" : "") + '>Income</option></select></label>' +
      '<label class="catm-field"><span>Colour</span><input name="category-color" type="color" value="' + esc(color) + '"></label>' +
      (uiState.reassignCategory ? '<label class="catm-field"><span>Move its entries to</span><select name="category-reassign">' + options + '</select></label>' : "") +
      '<button type="submit" class="catm-btn" data-variant="primary" data-testid="btn-save-category">' + (editing ? "Save changes" : "Add category") + '</button>' +
      '<button type="button" class="catm-btn" data-action="cancel">Cancel</button>' +
      '<p class="catm-error" id="catm-error" role="alert">' + esc(uiState.error) + '</p>' +
      '</form>';
  }

  function panelHtml() {
    return '<section class="card catm" aria-labelledby="catm-title">' +
      '<div class="catm-head"><h2 id="catm-title">Categories</h2>' +
      '<button type="button" class="catm-btn" data-variant="primary" data-testid="btn-add-category" data-action="add">Add category</button></div>' +
      '<p class="catm-sub">Every entry belongs to one category. Archive a category to keep its history but hide it from the picker.</p>' +
      '<div class="catm-groups" data-cat-groups>' + groupHtml("expense") + groupHtml("income") + '</div>' +
      '<div data-cat-form>' + (uiState.open ? formHtml() : "") + '</div>' +
      '</section>';
  }

  function paint(section) {
    if (!section) { return; }
    section.innerHTML = panelHtml();
  }

  function repaint() {
    var d = doc();
    if (!d) { return; }
    var section = d.getElementById("ledger-category-manager");
    if (section) { paint(section); }
  }

  function toast(message) {
    var app = global.RuledApp;
    if (app && typeof app.toast === "function") { try { app.toast(message, "info"); return; } catch (e) {} }
  }

  function submit(form) {
    var d = doc();
    var name = form.querySelector('[name="category-name"]').value;
    var kind = form.querySelector('[name="category-kind"]').value;
    var color = form.querySelector('[name="category-color"]').value;
    var reassignEl = form.querySelector('[name="category-reassign"]');
    var result;
    if (uiState.deleteId) {
      result = NS.cats.remove(uiState.deleteId, { reassignTo: reassignEl ? reassignEl.value : undefined });
    } else if (uiState.editingId) {
      result = NS.cats.update(uiState.editingId, { name: name, color: color, kind: kind });
    } else {
      result = NS.cats.add({ name: name, kind: kind, color: color });
    }
    if (!result.ok) {
      uiState.error = result.error || "That could not be saved.";
      repaint();
      var field = d && d.querySelector('#ledger-category-manager [name="category-name"]');
      if (field && result.errors && result.errors[0] && result.errors[0].field === "name") { field.focus(); }
      return;
    }
    uiState.open = false;
    uiState.editingId = null;
    uiState.deleteId = null;
    uiState.reassignCategory = false;
    uiState.error = "";
    repaint();
    if (isDelete) { toast("Category deleted and its entries moved."); } else { toast("Categories saved."); }
  }

  function bind(section) {
    if (!section || section.getAttribute("data-catm-bound")) { return; }
    section.setAttribute("data-catm-bound", "1");
    section.addEventListener("click", function (event) {
      var button = event.target && event.target.closest ? event.target.closest("[data-action]") : null;
      if (!button) { return; }
      var action = button.getAttribute("data-action");
      var id = button.getAttribute("data-id");
      uiState.error = "";
      if (action === "add") {
        uiState.open = true;
        uiState.editingId = null;
        uiState.deleteId = null;
        uiState.reassignCategory = false;
        repaint();
        var field = doc().querySelector('#ledger-category-manager [name="category-name"]');
        if (field) { field.focus(); }
        return;
      }
      if (action === "cancel") {
        uiState.open = false;
        uiState.editingId = null;
        uiState.deleteId = null;
        uiState.reassignCategory = false;
        uiState.error = "";
        repaint();
        return;
      }
      if (action === "seed") {
        var seeded = NS.cats.ensureDefaults();
        toast(seeded.created ? "Starter categories added." : "Categories already exist.");
        repaint();
        return;
      }
      var cat = NS.cats.get(id);
      if (!cat) { return; }
      if (action === "edit") {
        uiState.open = true;
        uiState.editingId = id;
        uiState.deleteId = null;
        uiState.reassignCategory = false;
        repaint();
        return;
      }
      if (action === "archive" || action === "restore") {
        var moved = action === "archive" ? NS.cats.archive(id) : NS.cats.restore(id);
        if (!moved.ok) { uiState.error = moved.error; }
        repaint();
        return;
      }
      if (action === "delete") {
        var used = usageOf(id);
        if (used > 0) {
          uiState.open = true;
          uiState.editingId = null;
          uiState.deleteId = id;
          uiState.reassignCategory = true;
          uiState.error = "";
          repaint();
          return;
        }
        var removed = NS.cats.remove(id);
        if (!removed.ok) { uiState.error = removed.error; }
        repaint();
        return;
      }
    });
    section.addEventListener("submit", function (event) {
      if (!event.target || !event.target.matches || !event.target.matches('[data-testid="form-category"]')) { return; }
      event.preventDefault();
      isDelete = !!uiState.deleteId;
      submit(event.target);
      isDelete = false;
    });
  }

  var isDelete = false;

  /* Re-render the list whenever the data changes, keeping an open form usable. */
  function watch() {
    var d = doc();
    if (!d) { return; }
    NS.bus.on("data:change", function (detail) {
      if (detail && detail.reason === "shell:set") { return; }
      repaint();
    });
    d.addEventListener("ledger:change", function () { /* already handled on the bus */ });
    var app = global.RuledApp;
    if (app && app.bus && typeof app.bus.on === "function") {
      app.bus.on("route:change", function () { later(autoMount); });
      app.bus.on("state:change", function () { later(autoMount); });
    }
  }

  function autoMount() {
    var d = doc();
    if (!d) { return; }
    var target = host();
    if (!target) { return; }
    ensureCss();
    var section = d.getElementById("ledger-category-manager");
    if (section && section.parentNode === target) { return; }
    if (section && section.parentNode) { section.parentNode.removeChild(section); }
    section = d.createElement("div");
    section.id = "ledger-category-manager";
    section.className = "catm-slot";
    paint(section);
    bind(section);
    target.appendChild(section);
  }

  function mount(root) {
    var d = doc();
    if (!d) { return null; }
    ensureCss();
    var target = root || host();
    if (!target) { return null; }
    var section = null;
    if (typeof target.querySelector === "function") { section = target.querySelector("#ledger-category-manager"); }
    if (!section) {
      section = d.createElement("div");
      section.id = "ledger-category-manager";
      target.appendChild(section);
    }
    paint(section);
    bind(section);
    return section;
  }

  /* A household that has never saved anything starts with the seed set, so the
     first transaction has a category to land in and every view agrees on one
     list. This is the only place the module writes without being asked. */
  (function seedFirstRun() {
    try {
      var initial = store.get();
      if (initial.categories.length === 0 && initial.transactions.length === 0) {
        ensureDefaults();
      }
    } catch (seedError) {
      if (global.console && console.warn) { console.warn("Categories could not be seeded:", seedError); }
    }
  })();

  (function bootUi() {
    var d = doc();
    if (!d) { return; }
    try {
      watch();
      var app = global.RuledApp;
      if (app && typeof app.register === "function") {
        /* the shell makes the slot and calls this on every render of the view */
        app.register("category-manager", { view: "budgets", render: function (root) { mount(root); } });
      }
      if (d.readyState === "loading") {
        d.addEventListener("DOMContentLoaded", function () { later(autoMount); });
      } else {
        later(autoMount);
      }
    } catch (uiError) {
      if (global.console && console.warn) { console.warn("Category manager did not mount:", uiError); }
    }
  })();

  NS.cats = {
    DEFAULTS: DEFAULTS,
    PALETTE: PALETTE,
    list: list,
    all: function () { return sortCats(allRaw()); },
    get: byId,
    byId: byId,
    byName: byName,
    add: add,
    update: update,
    rename: function (id, name) { return update(id, { name: name }); },
    recolor: function (id, color) { return update(id, { color: color }); },
    setOrder: setOrder,
    archive: archive,
    restore: restore,
    remove: remove,
    countBudgets: countBudgets,
    ensureDefaults: ensureDefaults,
    ensureSystem: ensureSystem,
    fallback: fallback,
    counts: counts,
    nextColor: nextColor,
    nameMap: nameMap,
    /* aliases, so a call that reads naturally works too */
    create: function (input) { return add(input); },
    delete: function (id, opts) { return remove(id, opts); },
    save: function (id, changes) { return update(id, changes); }
  };

  NS.cats.mount = mount;
  NS.cats.autoMount = autoMount;
  NS.cats.repaint = repaint;
})(typeof globalThis !== "undefined" ? globalThis : this);

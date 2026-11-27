/*!
 * Ledger data layer — store.js
 * Persistence, schema versioning, validation, import/export and the change bus.
 *
 * Load order in app/index.html (classic scripts, no build step):
 *   js/store.js  ->  js/categories.js  ->  js/transactions.js  ->  the rest  ->  js/app.js
 *
 * PUBLIC API (window.Ledger)
 * ---------------------------------------------------------------------------
 * Ledger.store
 *   .SCHEMA_VERSION                  number, currently 1
 *   .STORAGE_KEY                     localStorage key
 *   .get()                           the live state object (see shape below)
 *   .load()                          read localStorage once; safe to call twice
 *   .commit(reason)                  save state to localStorage, emit "data:change"
 *                                    -> {ok, error:null|{code,message}}
 *   .patch(partial, reason)          merge top-level keys (budgets/goals/bills belong
 *                                    to other modules) then commit
 *   .replace(doc, reason)            validate a whole document, swap it in, commit
 *   .reset({sample:true|false})      clear everything, optionally load sample data
 *   .exportJSON()                    deterministic JSON string (2-space indent)
 *   .exportObject()                  the same document as an object
 *   .importJSON(text, {mode})        mode "replace" (default) or "merge"
 *                                    -> {ok, counts, error, errors[]}
 *   .stats()                         {transactions, categories, months, bytes}
 *   .isLoaded()
 *   .reload()                        re-read storage, for a module that wrote it itself
 *   .toShellDoc()                    the flat document described below
 *   .adopt(doc)                      take a flat document as the truth (add/delete/edit)
 *   .SHELL_KEY                       "ruled.ledger.v1", the flat copy kept in step with
 *                                    every save so other views can read either key
 *
 * THE FLAT DOCUMENT (what the shell, budget, chart and goal views speak)
 *   {version:1, settings:{currency, locale, sample, month},
 *    categories:[{id, name, type, color}],
 *    transactions:[{id, type, amount (major units), date, categoryId, note, memo}],
 *    budgets, goals, bills}
 *   window.RuledStore (also Ledger.shell) is the bridge the shell detects:
 *     RuledStore.getState()      -> the flat document, derived from this state
 *     RuledStore.setState(doc)   -> adopt it: adds, edits and deletes, converts
 *                                   amounts to cents, keeps the fields the flat
 *                                   document does not carry (a goal's cadence,
 *                                   a bill's due date) by merging on id
 *     RuledStore.subscribe(fn)   -> fn(flatDocument) on every change, returns off
 *   In the flat document `note` is the label a household types and `memo` is the
 *   optional detail; this store keeps them as payee and note. Import and reset
 *   accept the flat document as well as this one.
 *
 *   window.AHB.store is the same object, for the sample, goal and bill modules:
 *     get()/getState()  setState(doc)/replaceState(doc)  addTransaction(txn)
 *     clear()           -> empty, categories kept    notify(ev)
 *   addTransaction takes the flat shape ({date, type, amount, categoryId, note,
 *   source, billId}) and keeps its extra fields, so a bill payment posted by the
 *   bills view is an ordinary ledger row with its billId intact.
 *
 *   Another module may also write localStorage directly; the store notices the
 *   bytes changing (within syncGapMs, 500 by default) and adopts them.
 *
 * Ledger.bus        .on(type, fn) -> unsubscribe fn, .off(type, fn), .emit(type, detail)
 *                   "*" receives every event. Every mutation emits exactly one domain
 *                   event and then one "data:change" event: redraw on "data:change".
 *                   Events are mirrored on document as a CustomEvent "ledger:change"
 *                   ({detail:{type, detail}}) and, when the shell has one, on
 *                   window.App.bus. Subscribe in exactly one place.
 *                   Domain events: tx:add tx:update tx:delete cat:add cat:update
 *                   cat:delete store:import store:reset data:change store:error
 *
 * Ledger.money      .parse(input) -> {ok, cents} | {ok:false, error:{code,message}}
 *                   .format(cents, {currency, sign, decimals}) -> "$1,234.56"
 *                   .toInput(cents) -> "1234.56"
 *                   .symbol(currency) -> "$"
 *                   .MAX_CENTS
 *
 * Ledger.util       .today() .isISODate(s) .monthOf(date) .monthRange(month)
 *                   .shiftMonth(month, delta) .monthLabel(month) .daysInMonth(month)
 *                   .uid(prefix) .trim .clone .isObj .stableStringify(v, indent)
 *                   .escapeHTML(s)  (for renderers outside this file)
 *
 * Ledger.validate   .category(input, {items, id})
 *                   .transaction(input, {categories, id})
 *                   both -> {ok, value, errors:[{field, code, message}]}
 *
 * STATE SHAPE
 *   {schemaVersion:1, updatedAt:"<ISO>", currency:"USD", sample:false,
 *    categories:[{id,name,kind:"expense"|"income",color:"#rrggbb",archived,system,order,
 *                 createdAt,updatedAt}],
 *    transactions:[{id,date:"YYYY-MM-DD",amountCents:int>0,kind:"expense"|"income",
 *                   categoryId,payee,note,createdAt,updatedAt}],
 *    ...anything else (budgets, goals, bills) is carried through untouched}
 *
 * Money is always an integer number of cents. No floats in state.
 */
(function (global) {
  "use strict";

  var NS = global.Ledger = global.Ledger || {};
  if (NS.store) { return; }

  var SCHEMA_VERSION = 1;
  var APP_ID = "ledger-budget";
  var STORAGE_KEY = "ledger.budget.v1";
  var LIMITS = {
    transactions: 5000,
    categories: 240,
    importChars: 5 * 1024 * 1024,
    payee: 80,
    note: 280,
    name: 40
  };
  var MAX_AMOUNT_CENTS = 99999999999; /* 999,999,999.99 */
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];
  var MIGRATIONS = {}; /* schema N -> function(doc) returning schema N+1 */

  /* ---------------------------------------------------------------- basics */

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function isArr(v) { return Object.prototype.toString.call(v) === "[object Array]"; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function trim(v) { return typeof v === "string" ? v.replace(/^\s+|\s+$/g, "") : ""; }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function clone(v) {
    if (v === null || typeof v !== "object") { return v; }
    var i, k, out;
    if (isArr(v)) {
      out = [];
      for (i = 0; i < v.length; i++) { out.push(clone(v[i])); }
      return out;
    }
    out = {};
    var keys = Object.keys(v);
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      if (v[k] !== undefined && typeof v[k] !== "function") { out[k] = clone(v[k]); }
    }
    return out;
  }

  function copyExtras(src, known, target) {
    var out = target || {};
    if (!isObj(src)) { return out; }
    var keys = Object.keys(src);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (known.indexOf(k) !== -1) { continue; }
      if (src[k] === undefined || typeof src[k] === "function") { continue; }
      out[k] = clone(src[k]);
    }
    return out;
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function nowStamp() {
    var d = new Date();
    return d.toISOString();
  }

  function isISODate(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) { return false; }
    var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
    if (m < 1 || m > 12 || d < 1 || d > 31) { return false; }
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function daysInMonth(month) {
    if (typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month)) { return 0; }
    var y = +month.slice(0, 4), m = +month.slice(5, 7);
    if (m < 1 || m > 12) { return 0; }
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }

  function monthRange(month) {
    var last = daysInMonth(month);
    if (!last) { return null; }
    return { from: month + "-01", to: month + "-" + pad2(last) };
  }

  function shiftMonth(month, delta) {
    if (typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month)) { return month; }
    var y = +month.slice(0, 4), m = +month.slice(5, 7) - 1 + delta;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + "-" + pad2(m + 1);
  }

  function monthLabel(month) {
    if (typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month)) { return ""; }
    var m = +month.slice(5, 7);
    return MONTHS[m - 1] + " " + month.slice(0, 4);
  }

  function escapeHTML(s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  var uidCounter = 0;
  function uid(prefix) {
    uidCounter += 1;
    var rand = "";
    try {
      var c = global.crypto;
      if (c && typeof c.getRandomValues === "function") {
        var buf = new Uint32Array(2);
        c.getRandomValues(buf);
        rand = buf[0].toString(36) + buf[1].toString(36);
      }
    } catch (e) { rand = ""; }
    if (!rand) { rand = Math.floor(Math.random() * 1e9).toString(36) + uidCounter.toString(36); }
    return (prefix || "id") + "_" + Date.now().toString(36) + "_" + rand.slice(0, 10);
  }

  function stableStringify(value, indent) {
    var gap = typeof indent === "number" ? new Array(indent + 1).join(" ") : (indent || "");
    return render(value, "");
    function render(v, cur) {
      if (v === null || v === undefined) { return "null"; }
      var t = typeof v;
      if (t === "number") { return isFinite(v) ? String(v) : "null"; }
      if (t === "boolean") { return v ? "true" : "false"; }
      if (t === "string") { return JSON.stringify(v); }
      if (t === "function") { return undefined; }
      var inner = cur + gap;
      var i, parts;
      if (isArr(v)) {
        if (!v.length) { return "[]"; }
        parts = [];
        for (i = 0; i < v.length; i++) {
          var s = render(v[i], inner);
          parts.push(s === undefined ? "null" : s);
        }
        return "[" + (gap ? "\n" + inner : "") + parts.join("," + (gap ? "\n" + inner : "")) +
          (gap ? "\n" + cur : "") + "]";
      }
      var keys = Object.keys(v).filter(function (k) {
        return v[k] !== undefined && typeof v[k] !== "function";
      }).sort();
      if (!keys.length) { return "{}"; }
      parts = [];
      for (i = 0; i < keys.length; i++) {
        parts.push(JSON.stringify(keys[i]) + (gap ? ": " : ":") + render(v[keys[i]], inner));
      }
      return "{" + (gap ? "\n" + inner : "") + parts.join("," + (gap ? "\n" + inner : "")) +
        (gap ? "\n" + cur : "") + "}";
    }
  }

  /* ------------------------------------------------------------------ bus */

  var listeners = Object.create(null);

  function normaliseType(type) { return typeof type === "string" ? type : "*"; }

  var bus = {
    on: function (type, fn) {
      if (typeof fn !== "function") { return function () {}; }
      var key = normaliseType(type);
      (listeners[key] || (listeners[key] = [])).push(fn);
      return function () { bus.off(key, fn); };
    },
    once: function (type, fn) {
      var off = bus.on(type, function (detail) { off(); fn(detail); });
      return off;
    },
    off: function (type, fn) {
      var key = normaliseType(type);
      var list = listeners[key];
      if (!list) { return; }
      var i = list.indexOf(fn);
      if (i !== -1) { list.splice(i, 1); }
      if (!list.length) { delete listeners[key]; }
    },
    emit: function (type, detail) {
      var key = normaliseType(type);
      var list = (listeners[key] || []).slice();
      var all = key === "*" ? [] : (listeners["*"] || []).slice();
      var i;
      for (i = 0; i < list.length; i++) { callOne(list[i], detail, type); }
      for (i = 0; i < all.length; i++) { callOne(all[i], detail, type); }
      return list.length + all.length;
    },
    count: function (type) { return (listeners[normaliseType(type)] || []).length; }
  };

  function callOne(fn, detail, type) {
    try { fn(detail, type); } catch (e) {
      try { if (global.console && console.error) { console.error("Ledger listener failed for " + type, e); } } catch (e2) {}
    }
  }

  /* Mirror an event to the document and to the shell bus, if either exists. */
  function broadcast(type, detail) {
    bus.emit(type, detail);
    try {
      if (global.document && typeof global.document.dispatchEvent === "function" &&
          typeof global.CustomEvent === "function") {
        global.document.dispatchEvent(new global.CustomEvent("ledger:change", {
          detail: { type: type, detail: detail }
        }));
      }
    } catch (e) {}
    try {
      var app = global.App;
      if (app && app.bus && app.bus !== bus && typeof app.bus.emit === "function") {
        app.bus.emit(type, detail);
      }
    } catch (e2) {}
  }

  /* ---------------------------------------------------------------- money */

  var SYMBOLS = { USD: "$", EUR: "\u20ac", GBP: "\u00a3", JPY: "\u00a5", CAD: "$", AUD: "$", NZD: "$", CHF: "CHF ", SEK: "kr ", INR: "\u20b9", BRL: "R$" };

  var money = {
    MAX_CENTS: MAX_AMOUNT_CENTS,
    symbol: function (code) { return SYMBOLS[code] || (code ? code + " " : "$"); },
    parse: function (input) {
      if (typeof input === "number") {
        if (!isFinite(input)) { return fail("bad-amount", "Enter an amount in numbers."); }
        var cents = Math.round(input * 100);
        if (Math.abs(input * 100 - cents) > 1e-6) {
          return fail("bad-amount", "Use at most two decimal places.");
        }
        return checkRange(cents);
      }
      if (typeof input !== "string") { return fail("bad-amount", "Enter an amount."); }
      var s = trim(input).replace(/[\s\u00a0]/g, "");
      if (!s) { return fail("bad-amount", "Enter an amount."); }
      s = s.replace(/^[\$\u20ac\u00a3\u00a5]/, "");
      if (/^\(.*\)$/.test(s)) { return fail("bad-amount", "Amounts are positive; pick expense or income instead of a minus sign."); }
      if (s.charAt(0) === "-") { return fail("bad-amount", "Amounts are positive; pick expense or income instead of a minus sign."); }
      s = s.replace(/,/g, "");
      if (!/^\d+(\.\d{1,2})?$/.test(s)) {
        if (/^\d+\.\d{3,}$/.test(s)) { return fail("bad-amount", "Use at most two decimal places."); }
        return fail("bad-amount", "Enter an amount like 42.50.");
      }
      var bits = s.split(".");
      var whole = parseInt(bits[0], 10);
      var frac = bits.length > 1 ? parseInt((bits[1] + "00").slice(0, 2), 10) : 0;
      return checkRange(whole * 100 + frac);
    },
    format: function (cents, opts) {
      opts = opts || {};
      var n = typeof cents === "number" && isFinite(cents) ? Math.round(cents) : 0;
      var negative = n < 0;
      var abs = Math.abs(n);
      var whole = Math.floor(abs / 100);
      var frac = abs % 100;
      var grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      var body = money.symbol(opts.currency) + grouped + (opts.decimals === false ? "" : "." + pad2(frac));
      if (negative) { return "-" + body; }
      if (opts.sign && n > 0) { return "+" + body; }
      return body;
    },
    toInput: function (cents) {
      var n = typeof cents === "number" && isFinite(cents) ? Math.round(cents) : 0;
      var sign = n < 0 ? "-" : "";
      var abs = Math.abs(n);
      return sign + Math.floor(abs / 100) + "." + pad2(abs % 100);
    }
  };

  function fail(code, message, field) {
    return { ok: false, error: { code: code, message: message, field: field || null } };
  }

  function checkRange(cents) {
    if (cents <= 0) { return fail("bad-amount", "Enter an amount greater than zero."); }
    if (cents > MAX_AMOUNT_CENTS) { return fail("bad-amount", "That amount is too large."); }
    return { ok: true, cents: cents };
  }

  /* ----------------------------------------------------------- validation */

  function textField(value, max, field, label, errors, required) {
    var v = trim(value === null || value === undefined ? "" : String(value));
    if (!v) {
      if (required) { errors.push({ field: field, code: "required", message: label + " is required." }); }
      return "";
    }
    if (v.length > max) {
      errors.push({ field: field, code: "too-long", message: label + " must be " + max + " characters or fewer." });
      return v.slice(0, max);
    }
    return v;
  }

  var CAT_KNOWN = ["id", "name", "kind", "color", "archived", "system", "order", "createdAt", "updatedAt"];
  var TX_KNOWN = ["id", "date", "amountCents", "amount", "kind", "categoryId", "payee", "note", "createdAt", "updatedAt"];

  function validateCategory(input, opts) {
    opts = opts || {};
    var errors = [];
    var src = isObj(input) ? input : {};
    var items = isArr(opts.items) ? opts.items : [];
    var id = typeof opts.id === "string" ? opts.id : (typeof src.id === "string" ? src.id : null);
    var declaredKind = src.kind !== undefined && src.kind !== null ? src.kind : src.type;
    var kind = declaredKind === "income" ? "income" : (declaredKind === "expense" ? "expense" : null);
    if (!kind) { errors.push({ field: "kind", code: "bad-kind", message: "Pick income or expense." }); }
    var name = textField(src.name, LIMITS.name, "name", "Name", errors, true);
    var color = trim(src.color) || "#6b7280";
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
      errors.push({ field: "color", code: "bad-color", message: "Pick a colour as a six-digit hex value." });
      color = "#6b7280";
    }
    if (name && kind) {
      var lower = name.toLowerCase();
      for (var i = 0; i < items.length; i++) {
        var other = items[i];
        if (!other || other.id === id) { continue; }
        if (other.kind === kind && trim(other.name).toLowerCase() === lower) {
          errors.push({ field: "name", code: "duplicate", message: "You already have a " + kind + " category called " + trim(other.name) + "." });
          break;
        }
      }
    }
    var value = {
      id: id || uid("cat"),
      name: name,
      kind: kind || "expense",
      color: color.toLowerCase(),
      archived: !!src.archived,
      system: !!src.system,
      order: typeof src.order === "number" && isFinite(src.order) ? src.order : items.length,
      createdAt: typeof src.createdAt === "string" ? src.createdAt : nowStamp(),
      updatedAt: typeof src.updatedAt === "string" && src.updatedAt ? src.updatedAt : nowStamp()
    };
    copyExtras(src, CAT_KNOWN, value);
    return { ok: errors.length === 0, value: value, errors: errors };
  }

  function validateTransaction(input, opts) {
    opts = opts || {};
    var errors = [];
    var src = isObj(input) ? input : {};
    var cats = isArr(opts.categories) ? opts.categories : [];
    var id = typeof opts.id === "string" ? opts.id : (typeof src.id === "string" ? src.id : null);

    var date = trim(src.date);
    if (!isISODate(date)) {
      errors.push({ field: "date", code: "bad-date", message: "Pick a date as YYYY-MM-DD." });
    }
    var declaredKind = src.kind !== undefined && src.kind !== null ? src.kind : src.type;
    var kind = declaredKind === "income" ? "income" : (declaredKind === "expense" ? "expense" : null);
    if (!kind) { errors.push({ field: "kind", code: "bad-kind", message: "Pick income or expense." }); }

    var cents = null;
    if (typeof src.amountCents === "number" && isFinite(src.amountCents)) {
      var ranged = checkRange(Math.round(src.amountCents));
      if (ranged.ok) { cents = ranged.cents; } else { errors.push({ field: "amount", code: ranged.error.code, message: ranged.error.message }); }
    } else if (src.amount !== undefined && src.amount !== null && src.amount !== "") {
      var parsed = money.parse(src.amount);
      if (parsed.ok) { cents = parsed.cents; } else { errors.push({ field: "amount", code: parsed.error.code, message: parsed.error.message }); }
    } else {
      errors.push({ field: "amount", code: "required", message: "Enter an amount." });
    }

    var categoryId = typeof src.categoryId === "string" && src.categoryId ? src.categoryId : null;
    var cat = null;
    if (categoryId) {
      for (var i = 0; i < cats.length; i++) {
        if (cats[i] && cats[i].id === categoryId) { cat = cats[i]; break; }
      }
      if (!cat) {
        errors.push({ field: "categoryId", code: "unknown-category", message: "That category no longer exists." });
      } else if (kind && cat.kind !== kind) {
        errors.push({ field: "categoryId", code: "kind-mismatch", message: cat.name + " is an " + cat.kind + " category." });
      }
    } else {
      errors.push({ field: "categoryId", code: "required", message: "Pick a category." });
    }

    var payeeSource = src.payee;
    if ((payeeSource === undefined || payeeSource === null || trim(payeeSource) === "") && trim(src.note)) {
      payeeSource = src.note;
    }
    var payee = textField(payeeSource, LIMITS.payee, "payee", "Payee", errors, true);
    var note = textField(src.note, LIMITS.note, "note", "Note", errors, false);

    var value = {
      id: id || uid("tx"),
      date: date,
      amountCents: cents === null ? 0 : cents,
      kind: kind || "expense",
      categoryId: categoryId || "",
      payee: payee,
      note: note,
      createdAt: typeof src.createdAt === "string" ? src.createdAt : nowStamp(),
      updatedAt: typeof src.updatedAt === "string" && src.updatedAt ? src.updatedAt : nowStamp()
    };
    copyExtras(src, TX_KNOWN, value);
    return { ok: errors.length === 0, value: value, errors: errors };
  }

  /* --------------------------------------------------------------- storage */

  var storageRef;
  var storageChecked = false;

  function storage() {
    if (storageChecked) { return storageRef; }
    storageChecked = true;
    storageRef = null;
    try {
      var s = global.localStorage;
      if (s) {
        var probe = "__ledger_probe__";
        s.setItem(probe, "1");
        s.removeItem(probe);
        storageRef = s;
      }
    } catch (e) { storageRef = null; }
    return storageRef;
  }

  /* ----------------------------------------------------------------- state */

  var state = null;
  var loaded = false;
  var loadError = null;

  function blankData(sample) {
    return {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: nowStamp(),
      currency: "USD",
      sample: !!sample,
      categories: [],
      transactions: [],
      budgets: {},
      goals: [],
      bills: []
    };
  }

  function normalize(raw) {
    var data = isObj(raw) ? clone(raw) : {};
    data.schemaVersion = SCHEMA_VERSION;
    data.currency = typeof data.currency === "string" && /^[A-Z]{3}$/.test(data.currency) ? data.currency : "USD";
    data.sample = !!data.sample;
    data.categories = isArr(data.categories) ? data.categories : [];
    data.transactions = isArr(data.transactions) ? data.transactions : [];
    if (typeof data.updatedAt !== "string" || !data.updatedAt) { data.updatedAt = nowStamp(); }
    return data;
  }

  function migrate(raw) {
    if (!isObj(raw)) {
      return { ok: false, error: { code: "not-an-object", message: "That file is not a Ledger backup (expected a JSON object)." } };
    }
    var doc = clone(raw);
    var v = doc.schemaVersion;
    if (v === undefined || v === null) {
      if (!isArr(doc.transactions) && !isArr(doc.categories)) {
        return { ok: false, error: { code: "missing-schema", message: "That JSON has no schemaVersion and no Ledger data in it." } };
      }
      doc.schemaVersion = 1;
      v = 1;
    }
    if (typeof v !== "number" || !isFinite(v) || v < 1 || Math.floor(v) !== v) {
      return { ok: false, error: { code: "bad-schema", message: "schemaVersion must be a whole number of 1 or more." } };
    }
    if (v > SCHEMA_VERSION) {
      return {
        ok: false,
        error: {
          code: "schema-newer",
          message: "That backup is from a newer version of the app (schema " + v + "); this build reads up to schema " + SCHEMA_VERSION + "."
        }
      };
    }
    while (v < SCHEMA_VERSION) {
      var step = MIGRATIONS[v];
      if (typeof step !== "function") {
        return { ok: false, error: { code: "no-migration", message: "No upgrade path from schema " + v + "." } };
      }
      doc = step(clone(doc));
      var next = doc.schemaVersion;
      if (typeof next !== "number" || next <= v) {
        return { ok: false, error: { code: "no-migration", message: "The upgrade from schema " + v + " did not advance." } };
      }
      v = next;
    }
    return { ok: true, value: doc };
  }

  function load() {
    if (loaded) { return state; }
    loaded = true;
    loadError = null;
    var s = storage();
    if (!s) {
      state = blankData(false);
      loadError = { code: "storage-unavailable", message: "This browser will not let the app save data, so nothing will persist after you close the tab." };
      return state;
    }
    var raw = null;
    try { raw = s.getItem(STORAGE_KEY); } catch (e) { raw = null; }
    if (!raw) {
      /* a save made by an older build (or by the shell alone) lives under its own key */
      try { raw = s.getItem(SHELL_KEY); } catch (e2) { raw = null; }
    }
    if (!raw) {
      state = blankData(false);
      return state;
    }
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      state = blankData(false);
      loadError = { code: "corrupt", message: "Saved data could not be read, so the app started empty. Your old data is still in this browser until the next save." };
      return state;
    }
    if (looksLikeShellDoc(parsed)) { parsed = shellToNative(parsed); }
    var m = migrate(parsed);
    if (!m.ok) {
      state = blankData(false);
      loadError = m.error;
      return state;
    }
    state = normalize(m.value);
    lastWrite = raw;
    return state;
  }

  /* Another module in this page may write localStorage itself (the sample
     banner does). If the bytes stopped being the ones we wrote, take them. */
  var lastWrite = null;
  var lastCheckAt = 0;
  var SYNC_GAP = 500;

  function adoptStored(raw) {
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return false; }
    if (looksLikeShellDoc(parsed)) { parsed = shellToNative(parsed); }
    var m = migrate(parsed);
    if (!m.ok) { return false; }
    state = normalize(m.value);
    loaded = true;
    lastWrite = raw;
    broadcast("data:change", { reason: "external", ok: true, error: null });
    return true;
  }

  function externalChanged() {
    var s = storage();
    if (!s) { return false; }
    var gap = NS.store && typeof NS.store.syncGapMs === "number" ? NS.store.syncGapMs : SYNC_GAP;
    var at = Date.now();
    if (at - lastCheckAt < gap) { return false; }
    lastCheckAt = at;
    var raw;
    try { raw = s.getItem(STORAGE_KEY); } catch (e) { return false; }
    if (raw === null || raw === lastWrite) { return false; }
    return adoptStored(raw);
  }

  function get() {
    if (!loaded) { return load(); }
    externalChanged();
    return state;
  }

  function isLoaded() { return loaded; }

  function persist() {
    var data = get();
    var s = storage();
    var result = { ok: true, error: null };
    if (!s) {
      result = { ok: false, error: { code: "storage-unavailable", message: "This browser will not let the app save data." } };
    } else {
      try {
        var payload = JSON.stringify(data);
        s.setItem(STORAGE_KEY, payload);
        lastWrite = payload;
        lastCheckAt = Date.now();
        try { s.setItem(SHELL_KEY, JSON.stringify(nativeToShell())); } catch (mirrorError) { /* the flat copy is a courtesy */ }
      } catch (e) {
        var full = e && (e.name === "QuotaExceededError" || e.code === 22);
        result = {
          ok: false,
          error: {
            code: full ? "storage-full" : "storage-error",
            message: full
              ? "This browser is out of room for saved data. Delete a few old transactions and try again."
              : "The change could not be saved to this browser."
          }
        };
      }
    }
    return result;
  }

  function announce(reason, result) {
    if (!result.ok) { broadcast("store:error", result.error); }
    broadcast("data:change", { reason: reason || "update", ok: result.ok, error: result.error });
    return result;
  }

  /* A real user change stamps the document; an import keeps the timestamp it
     carried so that export -> import -> export is byte for byte identical. */
  function commit(reason) {
    get().updatedAt = nowStamp();
    return announce(reason || "update", persist());
  }

  function patch(partial, reason) {
    if (!isObj(partial)) {
      return { ok: false, error: { code: "bad-patch", message: "patch() needs an object." } };
    }
    var data = get();
    var keys = Object.keys(partial);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === "schemaVersion") { continue; }
      data[k] = clone(partial[k]);
    }
    return commit(reason || "patch");
  }

  /* --------------------------------------------------- export and import */

  function sortCategoriesForExport(list) {
    return list.slice().sort(function (a, b) {
      if (a.kind !== b.kind) { return a.kind === "income" ? 1 : -1; }
      var ao = typeof a.order === "number" ? a.order : 0;
      var bo = typeof b.order === "number" ? b.order : 0;
      if (ao !== bo) { return ao - bo; }
      var an = String(a.name || "").toLowerCase();
      var bn = String(b.name || "").toLowerCase();
      if (an !== bn) { return an < bn ? -1 : 1; }
      return String(a.id) < String(b.id) ? -1 : (String(a.id) > String(b.id) ? 1 : 0);
    }).map(clone);
  }

  function sortTransactionsForExport(list) {
    return list.slice().sort(function (a, b) {
      if (a.date !== b.date) { return a.date < b.date ? -1 : 1; }
      var ac = String(a.createdAt || "");
      var bc = String(b.createdAt || "");
      if (ac !== bc) { return ac < bc ? -1 : 1; }
      return String(a.id) < String(b.id) ? -1 : (String(a.id) > String(b.id) ? 1 : 0);
    }).map(clone);
  }

  var DOCUMENT_KEYS = ["app", "schemaVersion", "exportedAt", "currency", "sample", "categories", "transactions"];

  function exportObject() {
    var data = get();
    var doc = {
      app: APP_ID,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: typeof data.updatedAt === "string" && data.updatedAt ? data.updatedAt : nowStamp(),
      currency: data.currency,
      sample: !!data.sample,
      categories: sortCategoriesForExport(data.categories),
      transactions: sortTransactionsForExport(data.transactions)
    };
    var keys = Object.keys(data);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === "updatedAt" || DOCUMENT_KEYS.indexOf(k) !== -1) { continue; }
      doc[k] = clone(data[k]);
    }
    return doc;
  }

  function exportJSON() {
    return stableStringify(exportObject(), 2) + "\n";
  }

  function importFail(code, message) {
    return {
      ok: false,
      error: message,
      errorDetail: { code: code, message: message },
      errors: [{ path: "", code: code, message: message }]
    };
  }

  function importJSON(text, opts) {
    opts = opts || {};
    var mode = opts.mode === "merge" ? "merge" : "replace";
    if (typeof text !== "string") {
      return importFail("not-text", "Import needs the JSON text of a Ledger backup.");
    }
    if (text.length > LIMITS.importChars) {
      return importFail("too-large", "That backup is larger than " + Math.round(LIMITS.importChars / 1048576) + " MB.");
    }
    var parsed;
    try { parsed = JSON.parse(text); } catch (e) {
      return importFail("bad-json", "That file is not valid JSON (" + (e && e.message ? e.message : "parse error") + ").");
    }
    if (looksLikeShellDoc(parsed)) { parsed = shellToNative(parsed); }
    var m = migrate(parsed);
    if (!m.ok) { return importFail(m.error.code, m.error.message); }
    var doc = m.value;

    var errors = [];
    var warnings = [];
    var catsIn = isArr(doc.categories) ? doc.categories : [];
    var txIn = isArr(doc.transactions) ? doc.transactions : [];
    if (!isArr(doc.categories)) { warnings.push("The backup had no categories list; only its transactions were read."); }
    if (!isArr(doc.transactions)) { warnings.push("The backup had no transactions list."); }
    if (catsIn.length > LIMITS.categories) {
      return importFail("too-many-categories", "That backup has " + catsIn.length + " categories; this app holds " + LIMITS.categories + ".");
    }
    if (txIn.length > LIMITS.transactions) {
      return importFail("too-many-transactions", "That backup has " + txIn.length + " transactions; this app holds " + LIMITS.transactions + ".");
    }

    var cleanCats = [];
    var seenIds = Object.create(null);
    var seenNames = Object.create(null);
    var i, r;
    for (i = 0; i < catsIn.length; i++) {
      r = validateCategory(catsIn[i], { items: catsIn, id: isObj(catsIn[i]) && typeof catsIn[i].id === "string" ? catsIn[i].id : null });
      if (!r.ok) {
        pushErrors(errors, "categories[" + i + "]", r.errors);
        continue;
      }
      var key = r.value.kind + "|" + r.value.name.toLowerCase();
      if (seenIds[r.value.id]) {
        pushErrors(errors, "categories[" + i + "]", [{ field: "id", code: "duplicate-id", message: "Two categories share the id " + r.value.id + "." }]);
        continue;
      }
      if (seenNames[key]) {
        pushErrors(errors, "categories[" + i + "]", [{ field: "name", code: "duplicate", message: "Two " + r.value.kind + " categories are called " + r.value.name + "." }]);
        continue;
      }
      seenIds[r.value.id] = true;
      seenNames[key] = true;
      cleanCats.push(r.value);
    }

    var cleanTx = [];
    var seenTx = Object.create(null);
    for (i = 0; i < txIn.length; i++) {
      r = validateTransaction(txIn[i], {
        categories: cleanCats.length ? cleanCats : catsIn,
        id: isObj(txIn[i]) && typeof txIn[i].id === "string" ? txIn[i].id : null
      });
      if (!r.ok) {
        pushErrors(errors, "transactions[" + i + "]", r.errors);
        continue;
      }
      if (seenTx[r.value.id]) {
        pushErrors(errors, "transactions[" + i + "]", [{ field: "id", code: "duplicate-id", message: "Two transactions share the id " + r.value.id + "." }]);
        continue;
      }
      seenTx[r.value.id] = true;
      cleanTx.push(r.value);
    }

    if (errors.length) {
      return {
        ok: false,
        error: errors.length === 1 ? errors[0].message : "That backup has " + errors.length + " problems; nothing was imported.",
        errorDetail: errors[0],
        errors: errors,
        truncated: !!errors.truncated
      };
    }

    var incoming = normalize({
      schemaVersion: SCHEMA_VERSION,
      updatedAt: typeof doc.exportedAt === "string" && doc.exportedAt ? doc.exportedAt :
        (typeof doc.updatedAt === "string" && doc.updatedAt ? doc.updatedAt : nowStamp()),
      currency: doc.currency,
      sample: doc.sample,
      categories: cleanCats,
      transactions: cleanTx
    });
    var extraKeys = Object.keys(doc);
    for (i = 0; i < extraKeys.length; i++) {
      var k = extraKeys[i];
      if (DOCUMENT_KEYS.indexOf(k) !== -1 || k === "updatedAt") { continue; }
      incoming[k] = clone(doc[k]);
    }

    var counts = { categories: cleanCats.length, transactions: cleanTx.length, replaced: mode === "replace" };
    if (mode === "merge") {
      var current = get();
      var catById = Object.create(null);
      for (i = 0; i < current.categories.length; i++) { catById[current.categories[i].id] = i; }
      for (i = 0; i < incoming.categories.length; i++) {
        var c = incoming.categories[i];
        if (catById[c.id] !== undefined) { current.categories[catById[c.id]] = c; } else { current.categories.push(c); }
      }
      var txById = Object.create(null);
      for (i = 0; i < current.transactions.length; i++) { txById[current.transactions[i].id] = i; }
      var added = 0, updated = 0;
      for (i = 0; i < incoming.transactions.length; i++) {
        var t = incoming.transactions[i];
        if (txById[t.id] !== undefined) { current.transactions[txById[t.id]] = t; updated += 1; } else { current.transactions.push(t); added += 1; }
      }
      var extraIncoming = Object.keys(incoming);
      for (i = 0; i < extraIncoming.length; i++) {
        var ek = extraIncoming[i];
        if (ek === "categories" || ek === "transactions" || ek === "schemaVersion" || ek === "updatedAt" ||
            ek === "currency" || ek === "sample") { continue; }
        current[ek] = clone(incoming[ek]);
      }
      if (incoming.sample) { current.sample = true; }
      counts.added = added;
      counts.updated = updated;
      announce("import", persist());
    } else {
      if (incoming.categories.length > LIMITS.categories || incoming.transactions.length > LIMITS.transactions) {
        return importFail("too-many", "That backup holds more rows than this app can keep.");
      }
      state = incoming;
      loaded = true;
      var savedReplace = announce("import", persist());
      if (!savedReplace.ok) { counts.saveError = savedReplace.error; }
    }
    if (warnings.length) { counts.warnings = warnings; }
    broadcast("store:import", counts);
    return { ok: true, counts: counts, warnings: warnings, errors: [] };
  }

  function pushErrors(errors, path, list) {
    for (var i = 0; i < list.length; i++) {
      if (errors.length >= 25) { errors.truncated = true; return; }
      errors.push({ path: path, field: list[i].field, code: list[i].code, message: path + ": " + list[i].message });
    }
  }

  function replace(doc, reason) {
    var res = importJSON(typeof doc === "string" ? doc : JSON.stringify(doc), { mode: "replace" });
    if (!res.ok) { return { ok: false, error: res.errorDetail, errors: res.errors }; }
    return { ok: true, error: null };
  }

  function sampleBuilder() {
    var modules = [NS.sample, NS.sampleData, NS.seed, global.SampleData,
      global.AHB && global.AHB.SampleData, global.LedgerSample];
    for (var i = 0; i < modules.length; i++) {
      var candidate = modules[i];
      if (!candidate) { continue; }
      var fn = candidate.buildSample || candidate.build || candidate.generate;
      if (typeof fn === "function") { return { module: candidate, build: fn }; }
    }
    return null;
  }

  function reset(opts) {
    opts = opts || {};
    var wantSample = opts.sample !== false;
    var next = blankData(!!wantSample);
    state = next;
    loaded = true;
    var note = null;
    var built = opts.doc || null;
    if (!built && wantSample) {
      var builder = sampleBuilder();
      if (builder) {
        try { built = builder.build.call(builder.module); } catch (e) {
          note = "Sample data could not be built, so the app starts empty.";
        }
      }
    }
    if (isObj(built)) {
      var source = looksLikeShellDoc(built) ? shellToNative(built) : built;
      var keys = Object.keys(source);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k === "schemaVersion") { continue; }
        state[k] = clone(source[k]);
      }
      state.sample = true;
    }
    var res = commit("reset");
    broadcast("store:reset", { sample: !!state.sample, note: note, ok: res.ok, error: res.error });
    return { ok: res.ok, error: res.error, sample: !!state.sample, note: note };
  }

  /* Re-read what is on disk. For a module that wrote localStorage itself. */
  function reload() {
    loaded = false;
    state = null;
    loadError = null;
    var data = load();
    broadcast("data:change", { reason: "reload", ok: true, error: null });
    return { ok: true, state: data, error: loadError };
  }

  function stats() {
    var data = get();
    var months = Object.create(null);
    for (var i = 0; i < data.transactions.length; i++) { months[data.transactions[i].date.slice(0, 7)] = true; }
    var bytes = 0;
    try { bytes = JSON.stringify(data).length; } catch (e) { bytes = 0; }
    return {
      transactions: data.transactions.length,
      categories: data.categories.length,
      months: Object.keys(months).length,
      bytes: bytes,
      sample: !!data.sample,
      storage: !!storage(),
      loadError: loadError
    };
  }

  function setCurrency(code) {
    if (typeof code !== "string" || !/^[A-Z]{3}$/.test(code)) {
      return { ok: false, error: { code: "bad-currency", message: "Use a three-letter currency code." } };
    }
    get().currency = code;
    return commit("currency");
  }

  /* ------------------------------------------------------- shell documents */

  /* The shell, the budget views and the sample builder speak one flat shape:
     {version, settings:{currency, locale, sample, month},
      categories:[{id, name, type|kind, color}],
      transactions:[{id, type, amount (major units), date, categoryId, note}],
      budgets, goals, bills}.
     The store reads and writes that shape as well as its own, so every module
     in the app is looking at the same household. Integer cents stay canonical
     inside the state; the flat shape converts at the edge. */

  var SHELL_KEY = "ruled.ledger.v1";

  function looksLikeShellDoc(doc) {
    if (!isObj(doc)) { return false; }
    if (isObj(doc.settings)) { return true; }
    var list = isArr(doc.transactions) ? doc.transactions : [];
    for (var i = 0; i < list.length; i++) {
      if (isObj(list[i]) && list[i].type !== undefined && list[i].amountCents === undefined) { return true; }
    }
    return false;
  }

  function shellToNative(doc) {
    var settings = isObj(doc.settings) ? doc.settings : {};
    var native = {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: (typeof doc.exportedAt === "string" && doc.exportedAt) ||
        (typeof doc.updatedAt === "string" && doc.updatedAt) || nowStamp(),
      currency: typeof settings.currency === "string" ? settings.currency
        : (typeof doc.currency === "string" ? doc.currency : "USD"),
      sample: !!(doc.sample || settings.sample),
      categories: [],
      transactions: []
    };
    var cats = isArr(doc.categories) ? doc.categories : [];
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i];
      if (!isObj(c)) { continue; }
      var cat = {
        id: typeof c.id === "string" ? c.id : undefined,
        name: c.name,
        kind: c.kind !== undefined && c.kind !== null ? c.kind : c.type,
        color: c.color,
        archived: !!c.archived,
        system: !!c.system
      };
      if (typeof c.order === "number") { cat.order = c.order; }
      if (typeof c.createdAt === "string") { cat.createdAt = c.createdAt; }
      if (typeof c.updatedAt === "string") { cat.updatedAt = c.updatedAt; }
      native.categories.push(copyExtras(c, CAT_KNOWN.concat(["type"]), cat));
    }
    var txs = isArr(doc.transactions) ? doc.transactions : [];
    for (var n = 0; n < txs.length; n++) {
      var t = txs[n];
      if (!isObj(t)) { continue; }
      /* the flat document is specified in major units, and that is the field a
         form edits, so it wins when the two disagree */
      var hasMajor = t.amount !== undefined && t.amount !== null && isFinite(Number(t.amount)) && Number(t.amount) !== 0;
      var hasCents = typeof t.amountCents === "number" && isFinite(t.amountCents);
      var cents = hasMajor ? Math.round(Number(t.amount) * 100) : (hasCents ? Math.round(t.amountCents) : 0);
      /* in the flat document `note` is the label the household types and `memo`
         is the optional detail; both survive a round trip */
      var payeeText = trim(t.note) || trim(t.payee);
      var memo = trim(t.memo);
      var tx = {
        id: typeof t.id === "string" ? t.id : undefined,
        date: t.date,
        amountCents: cents,
        kind: t.kind !== undefined && t.kind !== null ? t.kind : t.type,
        categoryId: typeof t.categoryId === "string" ? t.categoryId : (typeof t.category === "string" ? t.category : ""),
        payee: payeeText,
        note: memo
      };
      if (typeof t.createdAt === "string") { tx.createdAt = t.createdAt; }
      if (typeof t.updatedAt === "string") { tx.updatedAt = t.updatedAt; }
      native.transactions.push(copyExtras(t, TX_KNOWN.concat(["type", "amount", "note", "payee", "memo", "category"]), tx));
    }
    var skip = ["categories", "transactions", "settings", "app", "schemaVersion", "version",
      "currency", "sample", "exportedAt", "updatedAt"];
    var keys = Object.keys(doc);
    for (var k = 0; k < keys.length; k++) {
      if (skip.indexOf(keys[k]) !== -1) { continue; }
      native[keys[k]] = clone(doc[keys[k]]);
    }
    native.settings = {
      locale: typeof settings.locale === "string" ? settings.locale : "en-US",
      month: typeof settings.month === "string" ? settings.month : ""
    };
    return native;
  }

  function nativeToShell() {
    var data = get();
    var settings = isObj(data.settings) ? data.settings : {};
    var month = typeof settings.month === "string" && /^\d{4}-\d{2}$/.test(settings.month)
      ? settings.month : todayISO().slice(0, 7);
    var doc = {
      version: 1,
      app: APP_ID,
      schemaVersion: SCHEMA_VERSION,
      settings: {
        currency: data.currency,
        locale: typeof settings.locale === "string" ? settings.locale : "en-US",
        sample: !!data.sample,
        month: month
      },
      categories: [],
      transactions: [],
      budgets: isObj(data.budgets) ? clone(data.budgets) : {},
      goals: isArr(data.goals) ? clone(data.goals) : [],
      bills: isArr(data.bills) ? clone(data.bills) : []
    };
    var i, c, t;
    for (i = 0; i < data.categories.length; i++) {
      c = data.categories[i];
      doc.categories.push(copyExtras(c, CAT_KNOWN, {
        id: c.id, name: c.name, kind: c.kind, type: c.kind, color: c.color,
        archived: !!c.archived, system: !!c.system, order: c.order
      }));
    }
    for (i = 0; i < data.transactions.length; i++) {
      t = data.transactions[i];
      doc.transactions.push(copyExtras(t, TX_KNOWN, {
        id: t.id,
        type: t.kind,
        kind: t.kind,
        amount: t.amountCents / 100,
        amountCents: t.amountCents,
        date: t.date,
        categoryId: t.categoryId,
        note: t.payee || t.note,
        payee: t.payee,
        memo: t.note
      }));
    }
    var skipTop = ["schemaVersion", "updatedAt", "currency", "sample", "categories", "transactions",
      "budgets", "goals", "bills"];
    var keys = Object.keys(data);
    for (i = 0; i < keys.length; i++) {
      if (skipTop.indexOf(keys[i]) !== -1) { continue; }
      if (keys[i] === "settings") { continue; }
      doc[keys[i]] = clone(data[keys[i]]);
    }
    return doc;
  }

  /* Merge a list the shell hands back with ours, by id: fields the shell does
     not carry (a goal's cadence, a bill's next due date) survive a round trip,
     and anything the user deleted in the shell is gone. */
  function mergeById(existingList, incomingList) {
    var byId = Object.create(null);
    var i;
    if (isArr(existingList)) {
      for (i = 0; i < existingList.length; i++) {
        if (existingList[i] && existingList[i].id) { byId[existingList[i].id] = existingList[i]; }
      }
    }
    var out = [];
    for (i = 0; i < incomingList.length; i++) {
      var item = incomingList[i];
      if (!isObj(item) || !item.id) { out.push(clone(item)); continue; }
      var base = byId[item.id];
      if (!base) { out.push(clone(item)); continue; }
      var merged = clone(base);
      var keys = Object.keys(item);
      for (var k = 0; k < keys.length; k++) {
        if (item[keys[k]] === undefined) { continue; }
        merged[keys[k]] = clone(item[keys[k]]);
      }
      out.push(merged);
    }
    return out;
  }

  function applyShellState(next) {
    if (!isObj(next)) {
      return { ok: false, error: { code: "bad-state", message: "setState needs an object." } };
    }
    if (!looksLikeShellDoc(next)) { return replace(next, "shell:set"); }

    var incoming = shellToNative(next);
    var current = get();
    var existingCats = Object.create(null);
    var existingTx = Object.create(null);
    var i;
    for (i = 0; i < current.categories.length; i++) { existingCats[current.categories[i].id] = current.categories[i]; }
    for (i = 0; i < current.transactions.length; i++) { existingTx[current.transactions[i].id] = current.transactions[i]; }

    var cats = [];
    var dropped = 0;
    for (i = 0; i < incoming.categories.length; i++) {
      var cat = incoming.categories[i];
      var catBase = cat.id ? existingCats[cat.id] : null;
      if (catBase) {
        cat.system = !!catBase.system;
        cat.archived = !!catBase.archived;
        if (typeof cat.order !== "number") { cat.order = catBase.order; }
        if (!cat.createdAt) { cat.createdAt = catBase.createdAt; }
      }
      var catResult = validateCategory(cat, { items: cats, id: cat.id || null });
      if (catResult.ok) { cats.push(catResult.value); } else { dropped += 1; }
    }
    var txs = [];
    for (i = 0; i < incoming.transactions.length; i++) {
      var tx = incoming.transactions[i];
      var txBase = tx.id ? existingTx[tx.id] : null;
      if (txBase) {
        tx.createdAt = txBase.createdAt;
        if (trim(tx.payee) === trim(txBase.payee)) { tx.note = txBase.note; }
      }
      /* a row whose category the shell could not name still belongs to someone:
         give it the built-in bucket for its kind, else the first of that kind */
      var hasCat = false;
      for (var ci = 0; ci < cats.length; ci++) { if (cats[ci].id === tx.categoryId) { hasCat = true; break; } }
      if (!hasCat) {
        var wantKind = tx.kind === "income" ? "income" : "expense";
        var spare = null;
        for (var si = 0; si < cats.length; si++) {
          if (cats[si].system && cats[si].kind === wantKind) { spare = cats[si]; break; }
        }
        if (!spare) {
          for (var fi = 0; fi < cats.length; fi++) { if (cats[fi].kind === wantKind) { spare = cats[fi]; break; } }
        }
        if (spare) { tx.categoryId = spare.id; }
      }
      var txResult = validateTransaction(tx, { categories: cats, id: tx.id || null });
      if (txResult.ok) { txs.push(txResult.value); } else { dropped += 1; }
    }

    var nextState = {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: current.updatedAt,
      currency: incoming.currency,
      sample: incoming.sample,
      categories: cats,
      transactions: txs
    };
    var skip = ["schemaVersion", "updatedAt", "currency", "sample", "categories", "transactions"];
    var keys = Object.keys(incoming);
    for (i = 0; i < keys.length; i++) {
      if (skip.indexOf(keys[i]) !== -1) { continue; }
      nextState[keys[i]] = clone(incoming[keys[i]]);
    }
    if (isArr(incoming.goals)) { nextState.goals = mergeById(current.goals, incoming.goals); }
    if (isArr(incoming.bills)) { nextState.bills = mergeById(current.bills, incoming.bills); }
    if (!isObj(nextState.budgets)) { nextState.budgets = isObj(current.budgets) ? clone(current.budgets) : {}; }
    if (!isArr(nextState.goals)) { nextState.goals = isArr(current.goals) ? clone(current.goals) : []; }
    if (!isArr(nextState.bills)) { nextState.bills = isArr(current.bills) ? clone(current.bills) : []; }

    state = nextState;
    loaded = true;
    var saved = commit("shell:set");
    return { ok: saved.ok, error: saved.error, dropped: dropped, transactions: txs.length, categories: cats.length };
  }

  function clearKeepingCategories() {
    var current = get();
    var next = blankData(false);
    next.categories = current.categories.map(clone);
    state = next;
    loaded = true;
    var saved = commit("clear");
    broadcast("store:reset", { sample: false, cleared: true, ok: saved.ok, error: saved.error });
    return { ok: saved.ok, error: saved.error, sample: false, kept: next.categories.length };
  }

  function addOneTransaction(input) {
    var converted = shellToNative({ transactions: [isObj(input) ? input : {}] }).transactions[0];
    var result = validateTransaction(converted, { categories: get().categories, id: converted.id || null });
    if (!result.ok) {
      return { ok: false, error: result.errors[0].message, errors: result.errors, errorDetail: result.errors[0] };
    }
    if (get().transactions.length >= LIMITS.transactions) {
      return { ok: false, error: "This app holds " + LIMITS.transactions + " transactions.", errorDetail: { code: "too-many-transactions" } };
    }
    get().transactions.push(result.value);
    var saved = commit("txn:add");
    NS.emit("tx:add", { transaction: result.value, from: "bridge", saved: saved });
    return { ok: true, transaction: result.value, error: null, saveError: saved.error };
  }

  /* The bridge the shell looks for: globalThis.RuledStore. */
  var shellBridge = {
    name: "LedgerStore",
    version: SCHEMA_VERSION,
    getState: function () { return nativeToShell(); },
    setState: function (next) { return applyShellState(next); },
    /* the callback receives the flat document, like getState() */
    subscribe: function (fn) {
      if (typeof fn !== "function") { return function () {}; }
      return bus.on("data:change", function () {
        try { fn(nativeToShell()); } catch (listenerError) {
          try { if (global.console && console.error) { console.error("Ledger subscriber failed", listenerError); } } catch (ignored) {}
        }
      });
    },
    commit: function (reason) { return commit(reason); },
    patch: function (partial, reason) { return patch(partial, reason); },
    reset: function (opts) { return reset(opts); },
    exportJSON: function () { return exportJSON(); },
    importJSON: function (text, opts) { return importJSON(text, opts); },
    stats: function () { return stats(); },
    toShellDoc: function () { return nativeToShell(); },
    adopt: function (doc) { return applyShellState(doc); },
    /* the same object answers the AHB modules */
    get: function () { return nativeToShell(); },
    addTransaction: function (txn) { return addOneTransaction(txn); },
    notify: function (event) {
      var type = typeof event === "string" ? event : (event && event.type) || "notify";
      broadcast(type, event);
      return true;
    },
    replaceState: function (next) { return applyShellState(next); },
    clear: function () { return clearKeepingCategories(); }
  };

  /* ---------------------------------------------------------------- export */

  NS.bus = bus;
  NS.emit = broadcast;
  NS.money = money;
  NS.util = {
    today: todayISO,
    isISODate: isISODate,
    monthOf: function (dateStr) { return typeof dateStr === "string" ? dateStr.slice(0, 7) : ""; },
    monthRange: monthRange,
    shiftMonth: shiftMonth,
    monthLabel: monthLabel,
    daysInMonth: daysInMonth,
    uid: uid,
    trim: trim,
    clone: clone,
    isObj: isObj,
    isArray: isArr,
    stableStringify: stableStringify,
    escapeHTML: escapeHTML
  };
  NS.validate = {
    category: validateCategory,
    transaction: validateTransaction
  };
  NS.store = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    STORAGE_KEY: STORAGE_KEY,
    LIMITS: LIMITS,
    isLoaded: isLoaded,
    load: load,
    get: get,
    commit: commit,
    patch: patch,
    replace: replace,
    reset: reset,
    exportObject: exportObject,
    exportJSON: exportJSON,
    importJSON: importJSON,
    migrate: migrate,
    stats: stats,
    reload: reload,
    clearKeepingCategories: clearKeepingCategories,
    syncGapMs: 500,
    setCurrency: setCurrency,
    loadError: function () { return loadError; },
    isSample: function () { return !!get().sample; },
    /* aliases, so a call that reads naturally works too */
    getState: function () { return get(); },
    save: function (reason) { return commit(reason); },
    subscribe: function (fn) { return shellBridge.subscribe(fn); },
    exportData: function () { return exportJSON(); },
    importData: function (text, opts) { return importJSON(text, opts); },
    suggestFilename: function () { return "ledger-backup-" + todayISO() + ".json"; },
    SHELL_KEY: SHELL_KEY,
    toShellDoc: function () { return nativeToShell(); },
    adopt: function (doc) { return applyShellState(doc); },
    applyShellState: function (doc) { return applyShellState(doc); },
    looksLikeShellDoc: function (doc) { return looksLikeShellDoc(doc); }
  };

  /* The flat document the shell (and the budget, chart, goal and sample
     modules) already understands, served from this one store. */
  try {
    if (!global.RuledStore) { global.RuledStore = shellBridge; }
    var ahb = global.AHB = global.AHB || {};
    if (!ahb.store) { ahb.store = shellBridge; }
  } catch (bridgeError) { /* a locked-down host can refuse the property */ }
  NS.shell = shellBridge;

  load();
})(typeof globalThis !== "undefined" ? globalThis : this);

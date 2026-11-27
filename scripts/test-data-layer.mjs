#!/usr/bin/env node
/*
 * Headless check of the Ledger data layer: app/js/store.js, categories.js and
 * transactions.js, loaded into a vm context with a localStorage and a document
 * shim, then driven through add / edit / delete / filter / export / re-import.
 *
 *   node scripts/test-data-layer.mjs
 *
 * Exits 0 when every check passes, 1 when any fails. No browser, no network.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const SOURCES = ["app/js/store.js", "app/js/categories.js", "app/js/transactions.js"];
const loaded = SOURCES.map((file) => ({
  name: file,
  code: readFileSync(path.join(root, file), "utf8")
}));
const fixtureText = readFileSync(path.join(here, "fixtures", "data-layer-fixture.json"), "utf8");
const fixtureDoc = JSON.parse(fixtureText);

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log("ok   " + name);
  } catch (err) {
    failures.push({ name, message: err && err.message });
    console.log("FAIL " + name);
    console.log("     " + (err && err.message ? err.message : String(err)));
    if (err && err.stack) {
      const line = String(err.stack).split("\n").slice(1, 4).join("\n");
      console.log(line.split("\n").map((l) => "     " + l.trim()).join("\n"));
    }
  }
}

function assert(cond, message) {
  if (!cond) { throw new Error(message || "assertion failed"); }
}

function assertEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error((message ? message + ": " : "") + "expected " + e + ", got " + a);
  }
}

function makeLocalStorage(seed) {
  const data = new Map(Object.entries(seed || {}));
  const api = {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
    clear() { data.clear(); },
    dump() { return Object.fromEntries(data); }
  };
  Object.defineProperty(api, "length", { get() { return data.size; } });
  return api;
}

function makeDocument() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) { listeners.set(type, []); }
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const i = list.indexOf(fn);
      if (i !== -1) { list.splice(i, 1); }
    },
    dispatchEvent(event) {
      for (const fn of (listeners.get(event.type) || []).slice()) { fn(event); }
      return true;
    },
    count(type) { return (listeners.get(type) || []).length; }
  };
}

function boot(options = {}) {
  const storage = options.storage || makeLocalStorage(options.seed);
  const document = options.document || makeDocument();
  const sandbox = { localStorage: storage, document, console };
  sandbox.CustomEvent = class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  };
  if (options.noStorage) {
    delete sandbox.localStorage;
    Object.defineProperty(sandbox, "localStorage", {
      configurable: true,
      get() { throw new Error("storage is blocked in this profile"); }
    });
  }
  const context = vm.createContext(sandbox);
  for (const source of loaded) {
    vm.runInContext(source.code, context, { filename: source.name });
  }
  return { Ledger: context.Ledger, storage, document, context };
}

/* ------------------------------------------------------------------ checks */

check("the three modules parse and expose the documented namespace", () => {
  const { Ledger } = boot();
  assert(Ledger, "no Ledger namespace");
  for (const key of ["store", "bus", "money", "util", "validate"]) {
    assert(Ledger[key], "missing Ledger." + key);
  }
  for (const key of ["list", "get", "add", "update", "remove", "archive", "remove"]) {
    assert(typeof Ledger.cats[key] === "function", "missing Ledger.cats." + key);
  }
  for (const key of ["list", "add", "update", "remove", "totals", "byCategory", "byDay", "byMonth"]) {
    assert(typeof Ledger.tx[key] === "function", "missing Ledger.tx." + key);
  }
  assertEqual(Ledger.store.SCHEMA_VERSION, 1);
});

check("the modules fetch nothing and evaluate nothing", () => {
  for (const source of loaded) {
    for (const banned of ["fetch(", "XMLHttpRequest", "eval(", "new Function", "import(", "document.write"]) {
      assert(source.code.indexOf(banned) === -1, source.name + " uses " + banned);
    }
  }
});

check("a fresh browser starts on schema 1 with the seed categories and nothing else", () => {
  const { Ledger } = boot();
  const state = Ledger.store.get();
  assertEqual(state.schemaVersion, 1);
  assertEqual(state.currency, "USD");
  assertEqual(state.transactions.length, 0);
  assert(state.categories.length > 10, "the first run seeds the starter categories, got " + state.categories.length);
  assertEqual(state.sample, false);
  assertEqual(Ledger.store.stats().storage, true);
  assertEqual(Ledger.store.loadError(), null);
});

check("money parses to integer cents and formats back", () => {
  const { money } = boot().Ledger;
  assertEqual(money.parse("42.50").cents, 4250);
  assertEqual(money.parse("$1,234.5").cents, 123450);
  assertEqual(money.parse(12).cents, 1200);
  assertEqual(money.parse("0.01").cents, 1);
  assertEqual(money.parse("0").ok, false);
  assertEqual(money.parse("-3").ok, false);
  assertEqual(money.parse("(3.00)").ok, false);
  assertEqual(money.parse("1.234").ok, false);
  assertEqual(money.parse("abc").ok, false);
  assertEqual(money.parse("").ok, false);
  assertEqual(money.format(123456), "$1,234.56");
  assertEqual(money.format(-50000), "-$500.00");
  assertEqual(money.format(50000, { sign: true }), "+$500.00");
  assertEqual(money.toInput(4250), "42.50");
  assertEqual(money.toInput(5), "0.05");
});

check("seeding gives one Uncategorized per kind plus the seed categories", () => {
  const { Ledger } = boot();
  const result = Ledger.cats.ensureDefaults();
  assert(result.ok);
  assertEqual(result.created, 0, "the first run already seeded once");
  assertEqual(Ledger.cats.fallback("expense").id, "cat_uncat_expense");
  assertEqual(Ledger.cats.fallback("income").id, "cat_uncat_income");
  const expense = Ledger.cats.list({ kind: "expense" });
  assertEqual(expense.filter((c) => c.name === "Uncategorized").length, 1);
  assert(expense.some((c) => c.name === "Groceries"));
  assert(Ledger.cats.list({ kind: "income" }).some((c) => c.name === "Salary"));
  assertEqual(Ledger.cats.ensureDefaults().created, 0, "seeding twice adds nothing");
});

check("adds an expense and an income, both stored in integer cents", () => {
  const { Ledger } = boot();
  Ledger.cats.ensureDefaults();
  const groceries = Ledger.cats.byName("Groceries", "expense");
  const salary = Ledger.cats.byName("Salary", "income");
  const expense = Ledger.tx.add({ date: "2026-11-03", amount: "64.20", kind: "expense", categoryId: groceries.id, payee: "Corner Market", note: "weekly shop" });
  assert(expense.ok, expense.error);
  assertEqual(expense.transaction.amountCents, 6420);
  assertEqual(Number.isInteger(expense.transaction.amountCents), true);
  const income = Ledger.tx.add({ date: "2026-11-01", amount: 3200, kind: "income", categoryId: salary.id, payee: "Harbour Analytics" });
  assert(income.ok, income.error);
  assertEqual(income.transaction.amountCents, 320000);
  assertEqual(Ledger.tx.list({ month: "2026-11" }).length, 2);
  assertEqual(Ledger.tx.totals({ month: "2026-11" }).netCents, 313580);
});

check("rejects bad fields with the field named", () => {
  const { Ledger } = boot();
  Ledger.cats.ensureDefaults();
  const groceries = Ledger.cats.byName("Groceries", "expense");
  const salary = Ledger.cats.byName("Salary", "income");
  const bad = (input) => {
    const result = Ledger.tx.add(input);
    assert(!result.ok, "expected a rejection for " + JSON.stringify(input));
    return result;
  };
  assertEqual(bad({ date: "2026-02-30", amount: "10", kind: "expense", categoryId: groceries.id, payee: "x" }).errors[0].field, "date");
  assertEqual(bad({ date: "2026-11-03", amount: "0", kind: "expense", categoryId: groceries.id, payee: "x" }).errors[0].field, "amount");
  assertEqual(bad({ date: "2026-11-03", amount: "1.239", kind: "expense", categoryId: groceries.id, payee: "x" }).errors[0].field, "amount");
  assertEqual(bad({ date: "2026-11-03", amount: "10", kind: "expense", categoryId: "missing", payee: "x" }).errors[0].code, "unknown-category");
  assertEqual(bad({ date: "2026-11-03", amount: "10", kind: "expense", categoryId: salary.id, payee: "x" }).errors[0].code, "kind-mismatch");
  assertEqual(bad({ date: "2026-11-03", amount: "10", kind: "expense", categoryId: groceries.id, payee: "   " }).errors[0].code, "required");
  assertEqual(bad({ date: "2026-11-03", amount: "10", kind: "sideways", categoryId: groceries.id, payee: "x" }).errors[0].code, "bad-kind");
  assertEqual(Ledger.tx.list({}).length, 0, "nothing was written");
});

check("edits a transaction in place and keeps its id and createdAt", () => {
  const { Ledger } = boot();
  Ledger.cats.ensureDefaults();
  const groceries = Ledger.cats.byName("Groceries", "expense");
  const added = Ledger.tx.add({ date: "2026-11-03", amount: "64.20", kind: "expense", categoryId: groceries.id, payee: "Corner Market", note: "shop" });
  const id = added.transaction.id;
  const edited = Ledger.tx.update(id, { amount: "70.05", payee: "Corner Market Express", note: "bigger shop" });
  assert(edited.ok, edited.error);
  assertEqual(edited.transaction.id, id);
  assertEqual(edited.transaction.createdAt, added.transaction.createdAt);
  assertEqual(edited.transaction.amountCents, 7005);
  assertEqual(Ledger.tx.get(id).payee, "Corner Market Express");
  const moved = Ledger.tx.update(id, { date: "2026-12-01", kind: "income", categoryId: Ledger.cats.byName("Salary", "income").id });
  assert(moved.ok, moved.error);
  assertEqual(Ledger.tx.list({ month: "2026-11" }).length, 0);
  assertEqual(Ledger.tx.list({ month: "2026-12" }).length, 1);
  assertEqual(Ledger.tx.update("nope", { amount: "1" }).errorDetail.code, "not-found");
});

function seeded() {
  const app = boot();
  const result = app.Ledger.store.importJSON(fixtureText, { mode: "replace" });
  assert(result.ok, "fixture import failed: " + result.error);
  return app;
}

check("filters by month, date range, kind, category and amount", () => {
  const { Ledger } = seeded();
  assertEqual(Ledger.tx.list({ month: "2026-10" }).length, 7);
  assertEqual(Ledger.tx.list({ month: "2026-11" }).length, 5);
  assertEqual(Ledger.tx.list({ from: "2026-11-01", to: "2026-11-10" }).length, 3);
  assertEqual(Ledger.tx.list({ kind: "income" }).length, 2);
  assertEqual(Ledger.tx.list({ categoryId: "cat_fx_groceries" }).length, 3);
  assertEqual(Ledger.tx.list({ minCents: 10000, maxCents: 100000 }).length, 3);
  assertEqual(Ledger.tx.list({ month: "2026-11", kind: "expense", categoryId: "cat_fx_housing" }).length, 1);
  assertEqual(Ledger.tx.list({ limit: 3 }).length, 3);
  assertEqual(Ledger.tx.list({ limit: 3, offset: 10 }).length, 2);
});

check("search matches payee, note and category name, all terms required", () => {
  const { Ledger } = seeded();
  assertEqual(Ledger.tx.search("market").length, 3);
  assertEqual(Ledger.tx.search("market street").length, 3);
  assertEqual(Ledger.tx.search("october rent").length, 1);
  assertEqual(Ledger.tx.search("housing").length, 2, "matched through the category name");
  assertEqual(Ledger.tx.search("northgrid electricity").length, 2);
  assertEqual(Ledger.tx.search("market december").length, 0);
  assertEqual(Ledger.tx.search("MARKET").length, 3, "case insensitive");
});

check("sorts by date, amount and payee", () => {
  const { Ledger } = seeded();
  const newest = Ledger.tx.list({ sort: "date-desc" })[0];
  const oldest = Ledger.tx.list({ sort: "date-asc" })[0];
  assert(newest.date > oldest.date, "date order");
  const biggest = Ledger.tx.list({ sort: "amount-desc" })[0];
  assertEqual(biggest.amountCents, 312000);
  const smallest = Ledger.tx.list({ sort: "amount-asc" })[0];
  assertEqual(smallest.amountCents, 3890);
  const payees = Ledger.tx.list({ sort: "payee-asc" }).map((t) => t.payee.toLowerCase());
  const sorted = payees.slice().sort();
  assertEqual(payees, sorted);
});

check("totals give income, spending, balance and savings rate", () => {
  const { Ledger } = seeded();
  const nov = Ledger.tx.totals({ month: "2026-11" });
  assertEqual(nov.incomeCents, 48000);
  assertEqual(nov.expenseCents, 205270);
  assertEqual(nov.netCents, nov.incomeCents - nov.expenseCents);
  assertEqual(nov.count, 5);
  assert(nov.savingsRate < 0, "spending outpaced income in the fixture month");
  const oct = Ledger.tx.totals({ month: "2026-10" });
  assertEqual(oct.incomeCents, 312000);
  assert(oct.savingsRate > 0);
  assertEqual(Ledger.tx.totals({ q: "nomatch" }).count, 0);
});

check("byCategory ranks categories and shares add up", () => {
  const { Ledger } = seeded();
  const rows = Ledger.tx.byCategory({ month: "2026-11" });
  assert(rows.length >= 4);
  assertEqual(rows[0].name, "Housing");
  assertEqual(rows[0].totalCents, 185000);
  const share = rows.reduce((sum, row) => sum + row.share, 0);
  assert(share > 99 && share < 101, "shares total about 100, got " + share);
  const groceries = rows.find((row) => row.name === "Groceries");
  assertEqual(groceries.count, 1);
  assert(groceries.color.indexOf("#") === 0, "colour carried through");
});

check("byDay returns one row per day inside the month", () => {
  const { Ledger } = seeded();
  const days = Ledger.tx.byDay({ month: "2026-11" });
  assertEqual(days.length, 5);
  assertEqual(days[0].date, "2026-11-01");
  assertEqual(days[0].expenseCents, 185000);
  const income = days.find((d) => d.date === "2026-11-20");
  assertEqual(income.incomeCents, 48000);
  const october = Ledger.tx.byMonth("expense", 3);
  assertEqual(october.length, 3);
  assertEqual(october[2].month, Ledger.util.monthOf(Ledger.util.today()));
});

check("adds, renames and recolours a category, and refuses a duplicate name", () => {
  const { Ledger } = seeded();
  const added = Ledger.cats.add({ name: "Childcare", kind: "expense", color: "#123456" });
  assert(added.ok, added.error);
  assertEqual(added.category.color, "#123456");
  const renamed = Ledger.cats.update(added.category.id, { name: "Nursery", color: "#654321" });
  assert(renamed.ok, renamed.error);
  assertEqual(renamed.category.name, "Nursery");
  assertEqual(renamed.category.color, "#654321");
  assertEqual(Ledger.cats.byName("nursery", "expense").id, added.category.id);
  const dupe = Ledger.cats.update(added.category.id, { name: "Housing" });
  assert(!dupe.ok);
  assertEqual(dupe.errors[0].code, "duplicate");
  const badColor = Ledger.cats.add({ name: "Odd", kind: "expense", color: "red" });
  assert(!badColor.ok);
  assertEqual(badColor.errors[0].field, "color");
  const sameNameOtherKind = Ledger.cats.add({ name: "Housing", kind: "income", color: "#123456" });
  assert(sameNameOtherKind.ok, sameNameOtherKind.error);
});

check("archives a category, keeps it on old rows, hides it from pickers", () => {
  const { Ledger } = seeded();
  const archived = Ledger.cats.archive("cat_fx_eating");
  assert(archived.ok, archived.error);
  assertEqual(Ledger.cats.list({ kind: "expense" }).some((c) => c.id === "cat_fx_eating"), false);
  assertEqual(Ledger.cats.list({ kind: "expense", includeArchived: true }).some((c) => c.id === "cat_fx_eating"), true);
  assertEqual(Ledger.tx.get("tx_fx_006").categoryId, "cat_fx_eating");
  assertEqual(Ledger.tx.byCategory({ month: "2026-10" }).some((row) => row.name === "Eating out"), true);
  assert(Ledger.cats.restore("cat_fx_eating").ok);
  assertEqual(Ledger.cats.list({ kind: "expense" }).some((c) => c.id === "cat_fx_eating"), true);
  assertEqual(Ledger.cats.archive("cat_fx_eating").ok, true);
  const system = Ledger.cats.archive("cat_fx_uncat_expense");
  assert(!system.ok);
  assertEqual(system.errorDetail.code, "system-category");
});

check("refuses to delete a category in use, then moves its rows on reassign", () => {
  const { Ledger } = seeded();
  Ledger.store.patch({ budgets: { "2026-11": { cat_fx_utilities: 8000 } } }, "budget:set");
  const blocked = Ledger.cats.remove("cat_fx_utilities");
  assert(!blocked.ok);
  assertEqual(blocked.errorDetail.code, "category-in-use");
  assertEqual(blocked.errorDetail.usage.transactions, 2);
  assertEqual(blocked.errorDetail.usage.budgets, 1);
  const moved = Ledger.cats.remove("cat_fx_utilities", { reassignTo: "cat_fx_housing" });
  assert(moved.ok, moved.error);
  assertEqual(moved.moved, 2);
  assertEqual(Ledger.tx.list({ categoryId: "cat_fx_utilities" }).length, 0);
  assertEqual(Ledger.tx.list({ categoryId: "cat_fx_housing" }).length, 4);
  assertEqual(Ledger.cats.get("cat_fx_utilities"), null);
  assertEqual(Ledger.store.get().budgets["2026-11"].cat_fx_housing, 8000);
  assertEqual(Ledger.store.get().budgets["2026-11"].cat_fx_utilities, undefined);
  const wrongKind = Ledger.cats.remove("cat_fx_groceries", { reassignTo: "cat_fx_salary" });
  assert(!wrongKind.ok);
  assertEqual(wrongKind.errorDetail.code, "kind-mismatch");
});

check("deletes a transaction and it leaves every query", () => {
  const { Ledger } = seeded();
  assert(Ledger.tx.remove("tx_fx_003").ok);
  assertEqual(Ledger.tx.get("tx_fx_003"), null);
  assertEqual(Ledger.tx.list({ month: "2026-10" }).length, 6);
  assertEqual(Ledger.tx.totals({ month: "2026-10" }).expenseCents, 223415 - 14230);
  assertEqual(Ledger.tx.remove("tx_fx_003").errorDetail.code, "not-found");
  const bulk = Ledger.tx.removeMany(["tx_fx_004", "tx_fx_005"]);
  assert(bulk.ok);
  assertEqual(bulk.removed, 2);
  assertEqual(Ledger.tx.list({ month: "2026-10" }).length, 4);
});

check("export then re-import replace is byte for byte identical", () => {
  const { Ledger } = seeded();
  Ledger.tx.add({ date: "2026-11-22", amount: "12.00", kind: "expense", categoryId: "cat_fx_groceries", payee: "Bakery", note: "bread" });
  const first = Ledger.store.exportJSON();
  const parsed = JSON.parse(first);
  assertEqual(parsed.app, "ledger-budget");
  assertEqual(parsed.schemaVersion, 1);
  assert(parsed.exportedAt, "export carries a timestamp");
  assertEqual(parsed.transactions.length, 13);
  const result = Ledger.store.importJSON(first, { mode: "replace" });
  assert(result.ok, result.error);
  const second = Ledger.store.exportJSON();
  assertEqual(second === first, true, "the second export differs from the first");
  assertEqual(Ledger.store.exportJSON(), first, "a third export is still identical");
  assertEqual(Ledger.tx.list({}).length, 13);
});

check("a merge import adds new rows and updates matching ids without duplicating", () => {
  const { Ledger } = seeded();
  const doc = JSON.parse(fixtureText);
  doc.exportedAt = "2026-11-22T09:00:00.000Z";
  doc.transactions = doc.transactions.map((row) => (
    row.id === "tx_fx_009" ? { ...row, amountCents: 11000, updatedAt: "2026-11-22T09:00:00.000Z" } : row
  ));
  doc.transactions.push({
    id: "tx_fx_020",
    date: "2026-11-23",
    amountCents: 2599,
    kind: "expense",
    categoryId: "cat_fx_eating",
    payee: "Corner Cafe",
    note: "lunch",
    createdAt: "2026-11-23T12:00:00.000Z",
    updatedAt: "2026-11-23T12:00:00.000Z"
  });
  const before = Ledger.tx.list({}).length;
  const result = Ledger.store.importJSON(JSON.stringify(doc), { mode: "merge" });
  assert(result.ok, result.error);
  assertEqual(result.counts.added, 1);
  assertEqual(result.counts.updated, 12);
  assertEqual(Ledger.tx.list({}).length, before + 1);
  assertEqual(Ledger.tx.get("tx_fx_009").amountCents, 11000);
  assertEqual(Ledger.tx.get("tx_fx_020").payee, "Corner Cafe");
});

check("import reports bad JSON, a newer schema and invalid rows, and changes nothing", () => {
  const { Ledger } = seeded();
  const count = Ledger.tx.list({}).length;

  const badJson = Ledger.store.importJSON("{ not json");
  assert(!badJson.ok);
  assertEqual(badJson.errorDetail.code, "bad-json");

  const newer = JSON.parse(fixtureText);
  newer.schemaVersion = 99;
  const newerResult = Ledger.store.importJSON(JSON.stringify(newer));
  assert(!newerResult.ok);
  assertEqual(newerResult.errorDetail.code, "schema-newer");

  const notBackup = Ledger.store.importJSON(JSON.stringify({ hello: "world" }));
  assert(!notBackup.ok);
  assertEqual(notBackup.errorDetail.code, "missing-schema");

  const orphanDoc = JSON.parse(fixtureText);
  orphanDoc.transactions[0].categoryId = "cat_gone";
  const orphan = Ledger.store.importJSON(JSON.stringify(orphanDoc));
  assert(!orphan.ok);
  assertEqual(orphan.errors[0].code, "unknown-category");
  assert(orphan.errors[0].path.indexOf("transactions[0]") === 0, "error names the row: " + orphan.errors[0].path);

  const dupeDoc = JSON.parse(fixtureText);
  dupeDoc.categories.push({ ...dupeDoc.categories[2], id: "cat_fx_dupe" });
  const dupe = Ledger.store.importJSON(JSON.stringify(dupeDoc));
  assert(!dupe.ok);
  assertEqual(dupe.errors[0].code, "duplicate");

  const badAmountDoc = JSON.parse(fixtureText);
  badAmountDoc.transactions[1].amountCents = -5;
  const badAmount = Ledger.store.importJSON(JSON.stringify(badAmountDoc));
  assert(!badAmount.ok);
  assertEqual(badAmount.errors[0].field, "amount");

  assertEqual(Ledger.tx.list({}).length, count, "a failed import leaves the data alone");
});

check("data survives a reload from the same localStorage", () => {
  const app = seeded();
  app.Ledger.tx.add({ date: "2026-11-25", amount: "9.99", kind: "expense", categoryId: "cat_fx_groceries", payee: "Corner Bakery" });
  const reloaded = boot({ storage: app.storage });
  assertEqual(reloaded.Ledger.tx.list({}).length, 13);
  assertEqual(reloaded.Ledger.tx.search("corner bakery").length, 1);
  const exported = reloaded.Ledger.store.exportJSON();
  assertEqual(exported, app.Ledger.store.exportJSON(), "the same bytes come back after a reload");
});

check("a browser that blocks storage still works, and says so", () => {
  const app = boot({ noStorage: true });
  app.Ledger.cats.ensureDefaults();
  const result = app.Ledger.tx.add({ date: "2026-11-03", amount: "5", kind: "expense", categoryId: app.Ledger.cats.fallback("expense").id, payee: "Kiosk" });
  assert(result.ok);
  assertEqual(app.Ledger.store.stats().storage, false);
  assertEqual(result.saveError.code, "storage-unavailable");
  assertEqual(app.Ledger.tx.list({}).length, 1, "still usable in memory");
});

check("every mutation emits a domain event and a data:change event", () => {
  const app = seeded();
  const seen = [];
  const documentEvents = [];
  app.Ledger.bus.on("*", (detail, type) => seen.push(type));
  app.document.addEventListener("ledger:change", (event) => documentEvents.push(event.detail.type));
  app.Ledger.tx.add({ date: "2026-11-26", amount: "3.50", kind: "expense", categoryId: "cat_fx_eating", payee: "Coffee cart" });
  app.Ledger.cats.add({ name: "Garden", kind: "expense", color: "#336644" });
  app.Ledger.tx.remove("tx_fx_002");
  app.Ledger.store.importJSON(fixtureText, { mode: "replace" });
  assert(seen.indexOf("tx:add") !== -1, "tx:add seen");
  assert(seen.indexOf("cat:add") !== -1, "cat:add seen");
  assert(seen.indexOf("tx:delete") !== -1, "tx:delete seen");
  assert(seen.indexOf("store:import") !== -1, "store:import seen");
  assertEqual(seen.filter((type) => type === "data:change").length >= 4, true);
  assertEqual(documentEvents.indexOf("data:change") !== -1, true, "the document bus saw it too");
  const realError = console.error;
  console.error = () => {};
  const off = app.Ledger.bus.on("tx:add", () => { throw new Error("listener broke"); });
  const survived = app.Ledger.tx.add({ date: "2026-11-26", amount: "1.00", kind: "expense", categoryId: "cat_fx_eating", payee: "Tram" });
  console.error = realError;
  assert(survived.ok, "a throwing listener cannot block the write");
  off();
});

check("reset clears back to empty, with the sample flag either way", () => {
  const { Ledger } = seeded();
  const empty = Ledger.store.reset({ sample: false });
  assert(empty.ok, empty.error);
  assertEqual(Ledger.tx.list({}).length, 0);
  assertEqual(Ledger.cats.list({ kind: "expense", includeArchived: true }).length, 0);
  assertEqual(Ledger.store.get().sample, false);
  const sample = Ledger.store.reset({});
  assertEqual(sample.sample, true);
  assertEqual(Ledger.tx.list({}).length, 0, "no sample module loaded, so nothing was invented");
});

check("the fixture round-trips through export, replace-import and export", () => {
  const first = boot();
  const imported = first.Ledger.store.importJSON(fixtureText, { mode: "replace" });
  assert(imported.ok, imported.error);
  assertEqual(imported.counts.categories, fixtureDoc.categories.length);
  assertEqual(imported.counts.transactions, fixtureDoc.transactions.length);
  const exported = first.Ledger.store.exportJSON();
  const again = boot();
  const second = again.Ledger.store.importJSON(exported, { mode: "replace" });
  assert(second.ok, second.error);
  assertEqual(again.Ledger.store.exportJSON(), exported, "fixture export is byte-stable");
});

check("a corrupt save falls back to empty without throwing", () => {
  const storage = makeLocalStorage({ "ledger.budget.v1": "{ broken" });
  const app = boot({ storage });
  assertEqual(app.Ledger.tx.list({}).length, 0);
  assertEqual(app.Ledger.store.loadError().code, "corrupt");
  assert(app.Ledger.store.importJSON(fixtureText).ok);
  assertEqual(app.Ledger.tx.list({}).length, 12);
});

check("a full localStorage reports storage-full instead of losing the edit", () => {
  const app = boot();
  const storage = app.storage;
  storage.setItem = () => {
    const err = new Error("quota");
    err.name = "QuotaExceededError";
    throw err;
  };
  app.Ledger.cats.ensureDefaults();
  const result = app.Ledger.tx.add({ date: "2026-11-03", amount: "7", kind: "expense", categoryId: app.Ledger.cats.fallback("expense").id, payee: "Corner Shop" });
  assert(result.ok);
  assertEqual(result.saveError.code, "storage-full");
  assertEqual(app.Ledger.tx.list({}).length, 1, "the row stays in memory");
});

check("payee suggestions rank what the household already typed", () => {
  const { Ledger } = seeded();
  const suggestions = Ledger.tx.suggestPayees("corner", 5);
  assert(Array.isArray(suggestions));
  assertEqual(Ledger.tx.suggestPayees("market").length, 1);
  assertEqual(Ledger.tx.suggestPayees("market")[0].count, 3);
});

/* ------------------------------------------------ the flat shell document */

function shellFixture() {
  return {
    version: 1,
    settings: { currency: "USD", locale: "en-US", sample: true, month: "2026-11" },
    categories: [
      { id: "s_home", name: "Home", type: "expense", color: "#223344" },
      { id: "s_pay", name: "Pay", type: "income", color: "#334455" }
    ],
    transactions: [
      { id: "s1", type: "expense", amount: 45.6, date: "2026-11-05", categoryId: "s_home", note: "Bills" },
      { id: "s2", type: "income", amount: 3000, date: "2026-11-01", categoryId: "s_pay", note: "Wages" }
    ],
    budgets: { "2026-11": { s_home: 300 } },
    goals: [{ id: "g1", name: "Van", target: 5000, saved: 1200, contributes: 150 }],
    bills: [{ id: "b1", name: "Water", amount: 40, cadence: "monthly", nextDue: "2026-11-10", categoryId: "s_home" }]
  };
}

function sampleApp() {
  const app = boot();
  app.context.AHB = app.context.AHB || {};
  app.context.AHB.SampleData = { buildSample: () => shellFixture() };
  return app;
}

check("the bridge serves the flat document the shell expects", () => {
  const { Ledger, context } = seeded();
  const bridge = context.RuledStore;
  assert(bridge && typeof bridge.getState === "function", "RuledStore.getState is missing");
  const doc = bridge.getState();
  assertEqual(doc.version, 1);
  assertEqual(doc.settings.currency, "USD");
  assertEqual(doc.settings.sample, false);
  assertEqual(doc.transactions.length, 12);
  const row = doc.transactions.filter((t) => t.id === "tx_fx_009")[0];
  assertEqual(row.type, "expense");
  assertEqual(row.amount, 101.8, "major units for the shell");
  assertEqual(row.amountCents, 10180, "cents stay exact");
  assertEqual(row.note, "Market Street Co-op");
  assertEqual(doc.categories.filter((c) => c.id === "cat_fx_groceries")[0].type, "expense");
  assertEqual(doc.budgets, {});
  assertEqual(Ledger.tx.list({}).length, 12, "reading the document changes nothing");
});

check("the bridge takes an edited document back, deletes included", () => {
  const { Ledger, context } = seeded();
  const bridge = context.RuledStore;
  const doc = bridge.getState();
  doc.transactions = doc.transactions.filter((t) => t.id !== "tx_fx_008");
  const edited = doc.transactions.filter((t) => t.id === "tx_fx_009")[0];
  edited.note = "Co-op on the corner";
  edited.amount = 98.75;
  doc.transactions.push({ id: "tx_shell_new", type: "income", amount: 25, date: "2026-11-24", categoryId: "cat_fx_salary", note: "Refund" });
  const applied = bridge.setState(doc);
  assert(applied.ok, applied.error);
  assertEqual(applied.dropped, 0);
  assertEqual(Ledger.tx.get("tx_fx_008"), null, "the deleted row is gone");
  assertEqual(Ledger.tx.get("tx_fx_009").amountCents, 9875);
  assertEqual(Ledger.tx.get("tx_fx_009").payee, "Co-op on the corner");
  assertEqual(Ledger.tx.get("tx_shell_new").amountCents, 2500);
  assertEqual(Ledger.tx.get("tx_shell_new").kind, "income");
  assertEqual(Ledger.tx.list({}).length, 12);
  assertEqual(bridge.getState().transactions.length, 12);
});

check("an archived category reaches the shell still marked, so its picker can skip it", () => {
  const { Ledger, context } = seeded();
  const bridge = context.RuledStore;
  assert(Ledger.cats.archive("cat_fx_eating").ok);
  const doc = bridge.getState();
  const retired = doc.categories.filter((c) => c.id === "cat_fx_eating")[0];
  assertEqual(retired.archived, true, "the flat document carries the archived flag");
  assertEqual(retired.type, "expense", "and still carries what the pickers sort on");
  /* the shell's rule: a retired category is offered only while it is the value
     an existing entry already holds */
  const offered = (kind, selected) => doc.categories.filter(
    (c) => c.kind === kind && (!c.archived || c.id === selected)
  ).map((c) => c.id);
  assertEqual(offered("expense", null).indexOf("cat_fx_eating"), -1);
  assertEqual(offered("expense", "cat_fx_eating").indexOf("cat_fx_eating") !== -1, true);
  /* a shell save that echoes the flag straight back must not resurrect it */
  const round = bridge.setState(doc);
  assert(round.ok, round.error);
  assertEqual(Ledger.cats.get("cat_fx_eating").archived, true);
  assertEqual(Ledger.cats.list({ kind: "expense" }).some((c) => c.id === "cat_fx_eating"), false);
});

check("a save keeps the flat copy in step for the other modules", () => {
  const app = seeded();
  const before = app.Ledger.tx.list({}).length;
  app.Ledger.tx.add({ date: "2026-11-26", amount: "11.40", kind: "expense", categoryId: "cat_fx_groceries", payee: "Green Grocer" });
  const mirrored = JSON.parse(app.storage.getItem(app.Ledger.store.SHELL_KEY));
  assertEqual(mirrored.transactions.length, before + 1);
  const row = mirrored.transactions.filter((t) => t.payee === "Green Grocer")[0];
  assert(row, "the new row is in the flat copy");
  assertEqual(row.type, "expense");
  assertEqual(row.amountCents, 1140);
  assertEqual(app.Ledger.store.SHELL_KEY, "ruled.ledger.v1");
});

check("a flat save already on the device is adopted on first load", () => {
  const shell = shellFixture();
  const storage = makeLocalStorage({ "ruled.ledger.v1": JSON.stringify(shell) });
  const { Ledger } = boot({ storage });
  assertEqual(Ledger.store.get().currency, "USD");
  assertEqual(Ledger.tx.list({}).length, 2);
  assertEqual(Ledger.tx.get("s1").amountCents, 4560);
  assertEqual(Ledger.tx.get("s1").payee, "Bills");
  assertEqual(Ledger.cats.get("s_home").kind, "expense");
  assertEqual(Ledger.store.get().budgets["2026-11"].s_home, 300);
  assertEqual(Ledger.store.get().sample, true);
});

check("reset loads the sample household the sample module builds", () => {
  const app = sampleApp();
  const result = app.Ledger.store.reset({ sample: true });
  assert(result.ok, result.error);
  assertEqual(result.sample, true);
  assertEqual(app.Ledger.tx.list({}).length, 2);
  assertEqual(app.Ledger.tx.get("s1").amountCents, 4560);
  assertEqual(app.Ledger.tx.get("s2").kind, "income");
  assertEqual(app.Ledger.store.get().sample, true);
  assertEqual(app.Ledger.store.get().goals.length, 1);
  assertEqual(app.Ledger.store.get().bills.length, 1);
  const empty = app.Ledger.store.reset({ sample: false });
  assertEqual(empty.sample, false);
  assertEqual(app.Ledger.tx.list({}).length, 0);
});

check("a goal keeps the fields the shell does not carry", () => {
  const app = sampleApp();
  app.Ledger.store.reset({ sample: true });
  const bridge = app.context.RuledStore;
  const doc = bridge.getState();
  doc.goals[0].saved = 1500;
  doc.bills[0].name = "Water and waste";
  const applied = bridge.setState(doc);
  assert(applied.ok, applied.error);
  const goal = app.Ledger.store.get().goals[0];
  assertEqual(goal.saved, 1500);
  assertEqual(goal.target, 5000);
  assertEqual(goal.contributes, 150, "the extra field survived");
  const bill = app.Ledger.store.get().bills[0];
  assertEqual(bill.name, "Water and waste");
  assertEqual(bill.cadence, "monthly");
  assertEqual(bill.nextDue, "2026-11-10");
});

check("a flat backup imports through importJSON as well", () => {
  const { Ledger } = boot();
  const result = Ledger.store.importJSON(JSON.stringify(shellFixture()));
  assert(result.ok, result.error);
  assertEqual(result.counts.transactions, 2);
  assertEqual(result.counts.categories, 2);
  assertEqual(Ledger.tx.get("s2").amountCents, 300000);
  assert(Ledger.store.exportJSON().indexOf('"schemaVersion": 1') !== -1);
});

check("a transaction's detail survives the shell round trip", () => {
  const { Ledger, context } = seeded();
  const id = "tx_fx_002";
  assert(Ledger.tx.update(id, { note: "the big shop" }).ok);
  const doc = context.RuledStore.getState();
  const row = doc.transactions.filter((t) => t.id === id)[0];
  assertEqual(row.note, "Market Street Co-op", "the label is the note in the flat document");
  assertEqual(row.memo, "the big shop");
  assert(context.RuledStore.setState(doc).ok);
  assertEqual(Ledger.tx.get(id).note, "the big shop");
  assertEqual(Ledger.tx.get(id).payee, "Market Street Co-op");
  row.note = "Co-op";
  assert(context.RuledStore.setState(doc).ok);
  assertEqual(Ledger.tx.get(id).payee, "Co-op");
  assertEqual(Ledger.tx.get(id).note, "the big shop", "the detail stays when only the label changed");
});

check("a row the shell could not name lands in a bucket, not in the bin", () => {
  const app = sampleApp();
  app.Ledger.store.reset({ sample: true });
  const doc = app.context.RuledStore.getState();
  doc.transactions.push({ id: "s3", type: "expense", amount: 9.5, date: "2026-11-07", categoryId: "cat-other", note: "Odd one" });
  const applied = app.context.RuledStore.setState(doc);
  assert(applied.ok, applied.error);
  assertEqual(applied.dropped, 0, "the row was kept");
  assertEqual(app.Ledger.tx.get("s3").categoryId, "s_home", "moved to the first expense bucket");
});

/* --------------------------------------------- the AHB modules in this app */

check("AHB.store.addTransaction posts a bill payment through the ledger", () => {
  const app = sampleApp();
  app.Ledger.store.reset({ sample: true });
  const bridge = app.context.AHB.store;
  assert(bridge, "AHB.store was not registered");
  const posted = bridge.addTransaction({
    date: "2026-11-12", type: "expense", amount: 40.25, categoryId: "s_home",
    note: "Water bill", source: "bill", billId: "b1", id: "bill_post_1"
  });
  assert(posted.ok, posted.error);
  assertEqual(posted.transaction.amountCents, 4025);
  assertEqual(posted.transaction.source, "bill");
  assertEqual(posted.transaction.billId, "b1");
  const row = bridge.getState().transactions.filter((t) => t.id === "bill_post_1")[0];
  assertEqual(row.type, "expense");
  assertEqual(row.amount, 40.25);
  assertEqual(row.source, "bill", "the extra field survives");
  const refused = bridge.addTransaction({ date: "2026-11-12", type: "expense", amount: 0, categoryId: "s_home", note: "Nothing" });
  assert(!refused.ok, "a zero amount is refused");
});

check("AHB.store.clear keeps the categories and empties the rest", () => {
  const app = sampleApp();
  app.Ledger.store.reset({ sample: true });
  const bridge = app.context.AHB.store;
  const before = app.Ledger.store.get().categories.length;
  const cleared = bridge.clear();
  assert(cleared.ok, cleared.error);
  const state = app.Ledger.store.get();
  assertEqual(state.transactions.length, 0);
  assertEqual(state.goals.length, 0);
  assertEqual(state.bills.length, 0);
  assertEqual(Object.keys(state.budgets || {}).length, 0);
  assertEqual(state.sample, false);
  assertEqual(state.categories.length, before, "categories stay so an entry can be typed straight away");
});

check("AHB.store.notify reaches the bus and AHB.store.replaceState adopts a document", () => {
  const app = sampleApp();
  const seen = [];
  app.Ledger.bus.on("*", (detail, type) => seen.push(type));
  app.context.AHB.store.notify("sample");
  app.context.AHB.store.notify({ type: "sample:reload", note: "x" });
  assert(seen.indexOf("sample") !== -1);
  assert(seen.indexOf("sample:reload") !== -1);
  const adopted = app.context.AHB.store.replaceState(shellFixture());
  assert(adopted.ok, adopted.error);
  assertEqual(app.Ledger.tx.list({}).length, 2);
  assertEqual(app.Ledger.store.get().sample, true);
});

check("a bridge subscriber is handed the flat document, and can leave", () => {
  const { Ledger, context } = seeded();
  const seen = [];
  const off = context.RuledStore.subscribe((doc) => seen.push(doc));
  Ledger.tx.add({ date: "2026-11-27", amount: "4.00", kind: "expense", categoryId: "cat_fx_eating", payee: "Bakery" });
  assertEqual(seen.length, 1);
  assert(Array.isArray(seen[0].transactions), "a document, not an event, arrives");
  assertEqual(seen[0].transactions.length, 13);
  assertEqual(seen[0].settings.currency, "USD");
  off();
  Ledger.tx.add({ date: "2026-11-27", amount: "5.00", kind: "expense", categoryId: "cat_fx_eating", payee: "Bakery again" });
  assertEqual(seen.length, 1, "no more documents after unsubscribing");
});

check("the seed set carries the ids the shell and the modules fall back to", () => {
  const { Ledger } = boot();
  for (const id of ["cat-other", "cat-income", "cat-utilities", "cat_uncat_expense", "cat_uncat_income"]) {
    assert(Ledger.cats.get(id), "missing seed id " + id);
  }
  assertEqual(Ledger.cats.get("cat-other").kind, "expense");
  assertEqual(Ledger.cats.get("cat-income").kind, "income");
  assertEqual(Ledger.cats.get("cat-utilities").name, "Utilities");
});

/* ---------------------------------------------------------------- summary */

const total = passed + failures.length;
console.log("");
console.log("data layer: " + passed + "/" + total + " checks passed, " + failures.length + " failed");
if (failures.length) {
  for (const failure of failures) { console.log("  failed: " + failure.name + " — " + failure.message); }
  process.exit(1);
}
console.log("all data layer checks passed");

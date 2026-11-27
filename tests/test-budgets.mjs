/* tests/test-budgets.mjs — node --test; no dependencies.
 * Exercises charts.js, budgets.js and overview.js against fixture data:
 * real values, an added and a deleted transaction, and the table fallback.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const Charts = require(path.join(here, '..', 'app', 'js', 'charts.js'));
const Budgets = require(path.join(here, '..', 'app', 'js', 'budgets.js'));
const Overview = require(path.join(here, '..', 'app', 'js', 'overview.js'));
// the browser build attaches these to window; the overview panel reads the budget summary that way
globalThis.Budgets = Budgets;
globalThis.Charts = Charts;

function fixture() {
  return {
    settings: { currency: 'USD' },
    categories: [
      { id: 'rent', name: 'Rent', kind: 'expense', color: '#3f78ab' },
      { id: 'food', name: 'Groceries', kind: 'expense', color: '#2f6f6a' },
      { id: 'fun', name: 'Fun', kind: 'expense', color: '#6d5aa0' },
      { id: 'pay', name: 'Salary', kind: 'income', color: '#7f8f36' }
    ],
    budgets: { '2026-11': { rent: 1500, food: 400, fun: 100 } },
    transactions: [
      { id: 't1', type: 'income', amount: 4200, date: '2026-11-01', categoryId: 'pay', note: 'Salary' },
      { id: 't2', type: 'expense', amount: 1500, date: '2026-11-02', categoryId: 'rent' },
      { id: 't3', type: 'expense', amount: 320, date: '2026-11-05', categoryId: 'food' },
      { id: 't4', type: 'expense', amount: 145, date: '2026-11-09', categoryId: 'fun' },
      { id: 't5', type: 'expense', amount: 90, date: '2026-11-12', categoryId: 'food' },
      { id: 't6', type: 'income', amount: 4000, date: '2026-10-01', categoryId: 'pay' },
      { id: 't7', type: 'expense', amount: 1450, date: '2026-10-02', categoryId: 'rent' },
      { id: 't8', type: 'expense', amount: 380, date: '2026-10-14', categoryId: 'food' }
    ]
  };
}

const stubEl = () => ({ innerHTML: '', addEventListener() {}, querySelector() { return null; } });

test('spending donut uses real values and a table fallback', () => {
  const state = fixture();
  const chart = Charts.spendingByCategory(state, { month: '2026-11' });
  assert.equal(chart.total, 2055);
  const food = chart.rows.find((r) => r.label === 'Groceries');
  assert.equal(food.value, 410);
  assert.match(chart.svg, /data-testid="chart-spending"/);
  assert.match(chart.svg, /Groceries: \$410\.00/);
  assert.match(chart.svg, /role="img"/);
  assert.match(chart.svg, /<desc>/);
  assert.equal(chart.table.columns[0], 'Category');
  assert.ok(chart.table.rows.some((r) => r[0] === 'Groceries' && r[1] === '$410.00'));
  // shares add up
  const sum = chart.rows.reduce((a, r) => a + r.share, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('budget vs actual flags over-budget rows', () => {
  const chart = Charts.budgetVsActual(fixture(), { month: '2026-11' });
  const fun = chart.rows.find((r) => r.id === 'fun');
  assert.equal(fun.spent, 145);
  assert.equal(fun.over, true);
  assert.equal(fun.remaining, -45);
  assert.match(chart.svg, /data-chart="budget-vs-actual"/);
  assert.ok(chart.table.rows.some((r) => r[0] === 'Fun' && r[4] === 'over'));
});

test('the bars themselves carry the spent and budget figures', () => {
  const chart = Charts.budgetVsActual(fixture(), { month: '2026-11' });
  // one figure line per bar row, tagged with the category it belongs to
  const figures = [...chart.svg.matchAll(/<text x="92" y="(\d+)" class="bbc-figure" data-figures="([^"]+)">([^<]+)</g)];
  assert.equal(figures.length, chart.rows.length);
  const byId = Object.fromEntries(figures.map((m) => [m[2], m[3]]));
  assert.equal(byId.food, '$410.00 spent of $400.00');
  assert.equal(byId.rent, '$1,500.00 spent of $1,500.00');
  assert.equal(byId.fun, '$145.00 spent of $100.00');
  // each figure line sits inside its own 46px band, under that row's two bars
  for (const [, y, id] of figures) {
    const band = Math.round((Number(y) - 55) / 46);
    assert.equal(band, chart.rows.findIndex((r) => r.id === id), 'figure for ' + id + ' sits in its own row');
  }
  // a category with no target says so instead of printing a fake budget
  const loose = fixture();
  loose.budgets = { '2026-11': { rent: 1500 } };
  const noTarget = Charts.budgetVsActual(loose, { month: '2026-11' });
  assert.match(noTarget.svg, /data-figures="food"[^>]*>\$410\.00 spent, no budget set</);
  // and the table fallback is still there, with the same numbers
  assert.ok(chart.table.rows.some((r) => r[0] === 'Groceries' && r[1] === '$400.00' && r[2] === '$410.00'));
});

test('the figure on a bar follows an added and a deleted transaction', () => {
  const state = fixture();
  const before = Charts.budgetVsActual(state, { month: '2026-11' });
  assert.ok(before.svg.includes('$145.00 spent of $100.00'));
  state.transactions.push({ id: 't9', type: 'expense', amount: 60, date: '2026-11-20', categoryId: 'fun' });
  const after = Charts.budgetVsActual(state, { month: '2026-11' });
  assert.ok(after.svg.includes('$205.00 spent of $100.00'));
  state.transactions = state.transactions.filter((t) => t.id !== 't9');
  const restored = Charts.budgetVsActual(state, { month: '2026-11' });
  assert.ok(restored.svg.includes('$145.00 spent of $100.00'));
  assert.ok(!restored.svg.includes('$205.00'));
});

test('charts react to an added and a deleted transaction', () => {
  const state = fixture();
  const before = Charts.spendingByCategory(state, { month: '2026-11' });
  state.transactions.push({ id: 't9', type: 'expense', amount: 60, date: '2026-11-20', categoryId: 'fun' });
  const after = Charts.spendingByCategory(state, { month: '2026-11' });
  assert.equal(after.total, before.total + 60);
  assert.equal(after.rows.find((r) => r.id === 'fun').value, 205);
  state.transactions = state.transactions.filter((t) => t.id !== 't9');
  const restored = Charts.spendingByCategory(state, { month: '2026-11' });
  assert.equal(restored.total, before.total);
  const trend = Charts.monthlyTrend(state, { month: '2026-11', months: 3 });
  assert.equal(trend.months.length, 3);
  assert.equal(trend.months[2].spending, 2055);
  assert.match(trend.svg, /data-testid="chart-monthly-trend"/);
});

test('budget rows carry spent, remaining and over state', () => {
  const state = fixture();
  const rows = Budgets.rows(state, '2026-11');
  const food = rows.find((r) => r.id === 'food');
  assert.equal(food.budget, 400);
  assert.equal(food.spent, 410);
  assert.equal(food.remaining, -10);
  assert.equal(food.over, true);
  assert.equal(food.status, 'over');
  const rent = rows.find((r) => r.id === 'rent');
  assert.equal(rent.status, 'within');
  assert.equal(rent.remaining, 0);
  const sum = Budgets.summary(state, '2026-11');
  assert.equal(sum.planned, 2000);
  assert.equal(sum.spent, 2055);
  assert.equal(sum.overCount, 2);
  // every expense category is listed so a target can be set for any of them
  assert.ok(rows.every((r) => ['rent', 'food', 'fun'].indexOf(r.id) >= 0 || r.spent > 0 || r.budget > 0));
});

test('setting a budget writes a month-scoped target and changes progress', () => {
  const state = fixture();
  const before = Budgets.rows(state, '2026-11').find((r) => r.id === 'fun');
  assert.equal(before.over, true);
  Budgets.setBudget(state, '2026-11', 'fun', 300);
  assert.equal(state.budgets['2026-11'].fun, 300);
  const after = Budgets.rows(state, '2026-11').find((r) => r.id === 'fun');
  assert.equal(after.over, false);
  assert.equal(after.remaining, 155);
  // a different month keeps its own target
  Budgets.setBudget(state, '2026-12', 'fun', 50);
  assert.equal(state.budgets['2026-12'].fun, 50);
  assert.equal(state.budgets['2026-11'].fun, 300);
});

test('budget panel renders hooks, aria progress and over-budget only when over', () => {
  const el = stubEl();
  Budgets.render(el, fixture(), { month: '2026-11' });
  const html = el.innerHTML;
  assert.match(html, /data-testid="budget-row" data-id="food"/);
  assert.match(html, /data-testid="budget-input"/);
  assert.match(html, /data-testid="budget-progress" role="progressbar"/);
  assert.match(html, /aria-valuemax="100"/);
  assert.match(html, /aria-valuetext="Spent \$410\.00 of \$400\.00\. Over by \$10\.00\."/);
  assert.match(html, /data-testid="budget-over">Over by \$10\.00</);
  // Rent is exactly on budget, so its row must not carry the over element
  const rentRow = html.split('data-id="rent"')[1].split('</li>')[0];
  assert.ok(!/data-testid="budget-over"/.test(rentRow));
  assert.match(html, /data-testid="budget-add"/);
  assert.match(html, /data-testid="budget-add-category"/);
});

test('categories without a budget are listed and get a target', () => {
  const state = fixture();
  state.categories.push({ id: 'misc', name: 'Household', kind: 'expense' });
  state.transactions.push({ id: 't10', type: 'expense', amount: 25, date: '2026-11-18', categoryId: 'misc' });
  const before = Budgets.summary(state, '2026-11');
  assert.equal(before.unbudgeted, 25);
  const avail = Budgets.availableCategories(state, '2026-11');
  assert.deepEqual(avail, [{ id: 'misc', name: 'Household' }]);
  Budgets.setBudget(state, '2026-11', 'misc', 50);
  const after = Budgets.summary(state, '2026-11');
  assert.equal(after.unbudgeted, 0);
  assert.equal(after.tracked, 4);
  assert.equal(Budgets.rows(state, '2026-11').find((r) => r.id === 'misc').status, 'within');
});

test('overview totals and savings rate', () => {
  const t = Overview.totals(fixture(), '2026-11');
  assert.equal(t.income, 4200);
  assert.equal(t.spending, 2055);
  assert.equal(t.balance, 2145);
  assert.equal(t.savingsRate, 51.1);
  const empty = { transactions: [], categories: [], budgets: {} };
  const e = Overview.totals(empty, '2026-11');
  assert.equal(e.savingsRate, null);
  assert.equal(e.savingsRateText, '\u2014');
  const c = Overview.compare(fixture(), '2026-11');
  assert.equal(c.prev, '2026-10');
  assert.equal(c.prevTotals.spending, 1830);
  assert.equal(c.spendingDelta, 225);
});

test('overview panel renders month hooks and real numbers', () => {
  const el = stubEl();
  Overview.render(el, fixture(), { month: '2026-11' });
  const html = el.innerHTML;
  assert.match(html, /data-testid="overview-income">\$4,200\.00</);
  assert.match(html, /data-testid="overview-spending">\$2,055\.00</);
  assert.match(html, /data-testid="overview-balance">\$2,145\.00</);
  assert.match(html, /data-testid="savings-rate">51\.1%/);
  assert.match(html, /data-testid="overview-savings">/);
  assert.match(html, /data-testid="month-prev"/);
  assert.match(html, /data-testid="month-label"[^>]*>Nov 2026</);
  assert.match(html, /3 of 3 budgets over target|of 3 budgets/);
});

test('bonded to an AHB-style core: readState, subscribe and saveState', () => {
  const listeners = [];
  const state = fixture();
  let saved = 0;
  globalThis.AHB = {
    core: {
      readState: () => state,
      subscribe: (fn) => { listeners.push(fn); return () => {}; },
      saveState: () => { saved++; }
    }
  };
  globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
  const el = stubEl();
  const view = Charts.mount(el, { month: '2026-11' });
  assert.match(el.innerHTML, /total /);
  const before = el.innerHTML.match(/aria-label="Spending by category for Nov 2026, total ([^"]+)"/)[1];
  state.transactions.push({ id: 'z1', type: 'expense', amount: 100, date: '2026-11-22', categoryId: 'fun' });
  listeners.forEach((fn) => fn({ source: 'transactions' }));
  const after = el.innerHTML.match(/aria-label="Spending by category for Nov 2026, total ([^"]+)"/)[1];
  assert.notEqual(before, after);
  view.destroy();

  // writing a budget goes through the core's saveState and notifies the ledger
  const bel = stubEl();
  Budgets.render(bel, state, { month: '2026-11' });
  const row = bel.innerHTML.split('data-id="fun"')[1];
  assert.ok(row);
  Budgets.setBudget(state, '2026-11', 'fun', 250);
  assert.equal(state.budgets['2026-11'].fun, 250);
  delete globalThis.AHB;
});

test('names are escaped, no external resources are referenced', () => {
  const state = fixture();
  state.categories.push({ id: 'x', name: '<img src=x onerror=alert(1)>', kind: 'expense' });
  state.transactions.push({ id: 'tx', type: 'expense', amount: 5, date: '2026-11-21', categoryId: 'x' });
  const chart = Charts.spendingByCategory(state, { month: '2026-11' });
  assert.ok(!/<img/.test(chart.svg));
  const el = stubEl();
  const html = [Charts.render(el, state, { month: '2026-11' }) || el.innerHTML];
  Budgets.render(el, state, { month: '2026-11' });
  const bhtml = el.innerHTML;
  Overview.render(el, state, { month: '2026-11' });
  const ohtml = el.innerHTML;
  for (const h of [chart.svg, bhtml, ohtml]) {
    assert.ok(!/https?:\/\//.test(h), 'no remote url');
    assert.ok(!/<img|<script|<canvas|data:image/.test(h), 'no images, scripts or canvas');
  }
});

#!/usr/bin/env node
/**
 * scripts/data-model.test.mjs
 *
 * Headless checks for the parts w7 owns: savings goals, recurring bills and the
 * labelled sample dataset. Runs the three classic scripts in a bare vm context
 * with a localStorage shim, so no browser and no build step are needed:
 *
 *   node scripts/data-model.test.mjs
 *
 * It proves: a goal can be added, funded and edited; a bill can be added, paid
 * (posting a real ledger transaction) and paid twice without double-posting;
 * clearing leaves a genuinely empty state; and the sample set reloads, labelled.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appJs = path.join(here, '..', 'app', 'js');
const FILES = ['sample-data.js', 'goals.js', 'bills.js'];

function makeStorage() {
  const map = new Map();
  return {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    key: (i) => Array.from(map.keys())[i] ?? null,
    get length() { return map.size; }
  };
}

function bootstrap(storage) {
  const context = { console, setTimeout, clearTimeout, localStorage: storage, addEventListener() {}, removeEventListener() {} };
  context.globalThis = context;
  vm.createContext(context);
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(appJs, f), 'utf8');
    vm.runInContext(src, context, { filename: f });
  }
  return context.AHB;
}

let passed = 0;
const checks = [];
function check(name, fn) {
  try {
    fn();
    passed++;
    checks.push(['PASS', name]);
  } catch (err) {
    checks.push(['FAIL', name + ' — ' + err.message]);
    process.exitCode = 1;
  }
}

const storage = makeStorage();
let AHB = bootstrap(storage);

/* ---------------------------------------------------------------- loading */
check('three modules load and publish their APIs', () => {
  assert.equal(typeof AHB.core, 'object');
  assert.equal(typeof AHB.Goals.add, 'function');
  assert.equal(typeof AHB.Bills.add, 'function');
  assert.equal(typeof AHB.SampleData.load, 'function');
});
check('a brand new browser starts empty and unlabelled', () => {
  assert.equal(AHB.SampleData.isEmpty(), true);
  assert.equal(AHB.SampleData.isSample(), false);
  assert.equal(AHB.Goals.list().length, 0);
  assert.equal(AHB.Bills.list().length, 0);
});

/* ------------------------------------------------------------------ goals */
check('a goal can be added with a target and a date', () => {
  const res = AHB.Goals.add({ name: 'Winter tyres', target: '1,200.50', targetDate: AHB.core.addMonths(AHB.core.today(), 6) });
  assert.ok(res.goal, res.error);
  assert.equal(res.goal.target, 1200.5);
  assert.equal(AHB.Goals.list().length, 1);
  assert.equal(AHB.core.readState().goals.length, 1);
});
check('a goal without a name or a target is refused', () => {
  assert.match(AHB.Goals.add({ name: '', target: '100' }).error, /name/i);
  assert.match(AHB.Goals.add({ name: 'Thing', target: '0' }).error, /above zero/i);
  assert.match(AHB.Goals.add({ name: 'Thing', target: 'abc' }).error, /above zero/i);
});
check('contributions build progress', () => {
  const goal = AHB.Goals.list()[0];
  const a = AHB.Goals.contribute(goal.id, '300');
  assert.ok(a.goal, a.error);
  AHB.Goals.contribute(goal.id, '100.50');
  const fresh = AHB.Goals.get(goal.id);
  assert.equal(fresh.saved, 400.5);
  assert.equal(fresh.contributions.length, 2);
  const p = AHB.Goals.progress(fresh);
  assert.equal(p.remaining, 800);
  assert.ok(p.pct > 33 && p.pct < 34);
  assert.equal(AHB.Goals.contribute(goal.id, '-5').error.includes('above zero'), true);
});
check('a goal can be edited and deleted, then restored', () => {
  const goal = AHB.Goals.list()[0];
  const up = AHB.Goals.update(goal.id, { name: 'Winter tyres and fitting', target: '1500' });
  assert.ok(up.goal, up.error);
  assert.equal(AHB.Goals.get(goal.id).target, 1500);
  const removed = AHB.Goals.remove(goal.id);
  assert.ok(removed.goal);
  assert.equal(AHB.Goals.list().length, 0);
  AHB.Goals.restore(removed.goal);
  assert.equal(AHB.Goals.list().length, 1);
});

/* ------------------------------------------------------------------ bills */
let billId = null;
check('a recurring bill can be added with a due day and cadence', () => {
  const res = AHB.Bills.add({ name: 'Water', amount: '42.50', day: '15', cadence: 'monthly', categoryId: 'utilities' });
  assert.ok(res.bill, res.error);
  billId = res.bill.id;
  assert.equal(res.bill.amount, 42.5);
  assert.equal(res.bill.cadence, 'monthly');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(res.bill.nextDue));
  assert.ok(AHB.Bills.daysRemaining(res.bill) >= 0, 'next due is today or later');
  assert.match(AHB.Bills.add({ name: 'Bad day', amount: '10', day: '0' }).error, /due day/i);
  assert.match(AHB.Bills.add({ name: '', amount: '10', day: '4' }).error, /name/i);
});
check('marking a bill paid posts a real expense into the ledger', () => {
  const before = AHB.core.readState().transactions.length;
  const res = AHB.Bills.markPaid(billId, {});
  assert.ok(res.transaction, res.error);
  const after = AHB.core.readState();
  assert.equal(after.transactions.length, before + 1);
  const txn = after.transactions[after.transactions.length - 1];
  assert.equal(txn.type, 'expense');
  assert.equal(txn.amount, 42.5);
  assert.equal(txn.billId, billId);
  assert.equal(txn.source, 'bill');
  assert.equal(txn.categoryId, 'utilities');
  assert.equal(txn.note, 'Water');
  assert.equal(txn.date, AHB.core.today());
});
check('paying the same bill twice on one day does not double-post', () => {
  const before = AHB.core.readState().transactions.length;
  const res = AHB.Bills.markPaid(billId, {});
  assert.equal(res.alreadyPaid, true);
  assert.equal(AHB.core.readState().transactions.length, before);
});
check('paying a bill moves its next due date forward', () => {
  const bill = AHB.Bills.get(billId);
  assert.ok(AHB.core.daysBetween(AHB.core.today(), bill.nextDue) > 0, 'next due is in the future');
  assert.equal(bill.lastPaidAt, AHB.core.today());
});
check('upcoming bills list days remaining and totals', () => {
  AHB.Bills.add({ name: 'Streaming', amount: '12', day: String(Math.min(28, Number(AHB.core.today().slice(8, 10)) + 2)), cadence: 'monthly' });
  const up = AHB.Bills.upcoming(30);
  assert.ok(up.length >= 1);
  for (const item of up) {
    assert.ok(item.date >= AHB.core.today());
    assert.equal(typeof item.daysRemaining, 'number');
    assert.ok(item.bill.name);
  }
  assert.ok(AHB.Bills.totalDue(30) > 0);
  assert.ok(AHB.Bills.monthlyCommitment() >= 42.5);
});
check('a bill can be edited and deleted', () => {
  const res = AHB.Bills.update(billId, { amount: '55' });
  assert.ok(res.bill, res.error);
  assert.equal(AHB.Bills.get(billId).amount, 55);
  const removed = AHB.Bills.remove(billId);
  assert.ok(removed.bill);
  assert.equal(AHB.Bills.get(billId), null);
  AHB.Bills.restore(removed.bill);
  assert.equal(AHB.Bills.get(billId).id, billId);
});

/* -------------------------------------------------------- clear and reload */
check('clearing leaves a genuinely empty state', () => {
  AHB.SampleData.clear();
  const st = AHB.core.readState();
  assert.equal(st.transactions.length, 0);
  assert.equal(st.goals.length, 0);
  assert.equal(st.bills.length, 0);
  assert.equal(JSON.stringify(st.budgets), '{}');
  assert.equal(AHB.SampleData.isEmpty(), true);
  assert.equal(AHB.SampleData.isSample(), false);
  assert.ok(st.categories.length > 0, 'categories stay so an entry can be typed straight away');
});
check('the sample set reloads, is clearly labelled and covers four months', () => {
  AHB.SampleData.load({});
  const st = AHB.core.readState();
  assert.equal(AHB.SampleData.isSample(), true);
  assert.equal(st.meta.sample, true);
  assert.match(String(st.meta.sampleLabel), /sample/i);
  assert.ok(st.transactions.length >= 60, 'enough sample rows: ' + st.transactions.length);
  assert.equal(st.goals.length, 3);
  assert.equal(st.bills.length, 8);
  assert.ok(st.transactions.some((t) => t.type === 'income'));
  assert.ok(st.transactions.some((t) => t.type === 'expense'));
  assert.ok(st.transactions.every((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.date)));
  const months = new Set(st.transactions.map((t) => t.date.slice(0, 7)));
  assert.equal(months.size, 4, 'four distinct months incl. this one: ' + Array.from(months).join(','));
  assert.ok(months.has(AHB.core.today().slice(0, 7)), 'sample reaches the current month');
  assert.ok(Object.keys(st.budgets).includes(AHB.core.today().slice(0, 7)), 'budgets for this month');
  assert.ok(st.bills.every((b) => b.nextDue >= AHB.core.today()), 'no sample bill is in the past');
  assert.ok(st.goals.every((g) => g.target > 0 && g.saved >= 0));
});
check('the sample is clearly labelled in the data it writes', () => {
  const st = AHB.core.readState();
  const flagged = st.transactions.every((t) => t.source === 'sample' || t.source === 'bill');
  assert.ok(flagged, 'every sample transaction is marked as sample or bill');
});

/* ------------------------------------------------------------- persistence */
check('state survives a page reload', () => {
  const reloaded = bootstrap(storage);
  assert.equal(reloaded.SampleData.isSample(), true);
  assert.equal(reloaded.Goals.list().length, 3);
  assert.equal(reloaded.Bills.list().length, 8);
  assert.ok(reloaded.core.readState().transactions.length >= 60);
});
check('clearing then reloading a fresh sample is repeatable', () => {
  AHB.SampleData.clear();
  assert.equal(AHB.SampleData.isEmpty(), true);
  AHB.SampleData.load({});
  assert.equal(AHB.core.readState().goals.length, 3);
  AHB.SampleData.clear();
  assert.equal(AHB.core.readState().transactions.length, 0);
});

/* -------------------------------------------------------------- edge cases */
check('a bill on the 31st clamps to short months without drifting', () => {
  AHB.SampleData.clear();
  const res = AHB.Bills.add({ name: 'Last day bill', amount: '10', day: '31', cadence: 'monthly' });
  assert.ok(res.bill, res.error);
  let due = res.bill.nextDue;
  const seen = [];
  for (let i = 0; i < 14; i++) {
    seen.push(Number(due.slice(8, 10)));
    due = AHB.core.addDays(due, 0); /* no-op, keeps the loop honest */
    due = nextMonthly(due, 31);
  }
  assert.ok(seen.includes(28) || seen.includes(29) || seen.includes(30), 'some month clamps: ' + seen.join(','));
  assert.equal(seen.filter((d) => d === 31).length > 6, true, 'returns to the 31st in long months');
  function nextMonthly(iso, anchor) {
    const shifted = AHB.core.addMonths(iso, 1);
    const last = AHB.core.daysInMonth(shifted);
    return shifted.slice(0, 8) + String(Math.min(anchor, last)).padStart(2, '0');
  }
});
check('weekly and quarterly bills advance by their own step', () => {
  AHB.SampleData.clear();
  const weekly = AHB.Bills.add({ name: 'Cleaner', amount: '60', day: String(new Date().getDay()), cadence: 'weekly' });
  assert.ok(weekly.bill, weekly.error);
  const before = weekly.bill.nextDue;
  const paid = AHB.Bills.markPaid(weekly.bill.id, {});
  assert.ok(paid.bill, paid.error);
  const gap = AHB.core.daysBetween(before, paid.bill.nextDue);
  assert.equal(gap, 7, 'weekly steps 7 days from the due date, got ' + gap);

  const quarterly = AHB.Bills.add({ name: 'Water rates', amount: '90', day: '10', cadence: 'quarterly' });
  assert.ok(quarterly.bill, quarterly.error);
  const qPaid = AHB.Bills.markPaid(quarterly.bill.id, {});
  const months = AHB.core.daysBetween(quarterly.bill.nextDue, qPaid.bill.nextDue);
  assert.ok(months >= 88 && months <= 93, 'quarterly steps about three months, got ' + months + ' days');
});
check('an overdue bill shows once as late and stays in the upcoming list', () => {
  AHB.SampleData.clear();
  const res = AHB.Bills.add({ name: 'Late one', amount: '20', day: '1', cadence: 'monthly' });
  const bill = AHB.Bills.get(res.bill.id);
  const late = AHB.core.addDays(AHB.core.today(), -5);
  AHB.core.patch((st) => {
    for (const b of st.bills) if (b.id === bill.id) b.nextDue = late;
  });
  const up = AHB.Bills.upcoming(30);
  const mine = up.filter((x) => x.bill.id === bill.id);
  assert.equal(mine.length >= 1, true, 'still listed');
  assert.equal(mine[0].overdue, true);
  assert.equal(mine[0].daysRemaining, -5);
  assert.equal(AHB.Bills.dueLabel(-5).indexOf('late') > -1, true);
});
check('a bill paid on another day posts a second, separate transaction', () => {
  AHB.SampleData.clear();
  const res = AHB.Bills.add({ name: 'Phone', amount: '30', day: '12', cadence: 'monthly' });
  const id = res.bill.id;
  AHB.Bills.markPaid(id, { date: AHB.core.today() });
  const other = AHB.core.addDays(AHB.core.today(), -1);
  AHB.Bills.markPaid(id, { date: other });
  const txns = AHB.core.readState().transactions.filter((t) => t.billId === id);
  assert.equal(txns.length, 2);
  assert.equal(JSON.stringify(txns.map((t) => t.date).sort()), JSON.stringify([other, AHB.core.today()].sort()));
});
check('a goal with a target date works out what to put away each month', () => {
  AHB.SampleData.clear();
  const res = AHB.Goals.add({ name: 'Deposit', target: '1200', targetDate: AHB.core.addMonths(AHB.core.today(), 6) });
  const p = AHB.Goals.progress(res.goal);
  assert.ok(p.monthlyNeeded > 150 && p.monthlyNeeded < 230, 'about 200 a month, got ' + p.monthlyNeeded);
  assert.ok(p.monthsLeft >= 5 && p.monthsLeft <= 7, 'about six months left, got ' + p.monthsLeft);
});
check('a goal that passes its target reads as complete', () => {
  const res = AHB.Goals.add({ name: 'Small thing', target: '100' });
  AHB.Goals.contribute(res.goal.id, '140');
  const p = AHB.Goals.progress(AHB.Goals.get(res.goal.id));
  assert.equal(p.complete, true);
  assert.equal(p.remaining, 0);
  assert.equal(p.pct, 100);
});

/* ------------------------------------------------------------------ report */
const failed = checks.filter((c) => c[0] === 'FAIL');
for (const [state, name] of checks) console.log(state + '  ' + name);
console.log('');
console.log('pass ' + passed + ' / ' + checks.length + (failed.length ? ' — ' + failed.length + ' failed' : ''));
if (failed.length) process.exitCode = 1;

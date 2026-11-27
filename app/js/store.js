// store.js — the ledger itself: the figures, where they are kept, and the
// arithmetic every screen asks for. Nothing here touches the DOM.

const KEY = 'hearth-ledger/v1';
const SCHEMA = 1;

export const MONTH_NAMES = ['January','February','March','April','May','June',
  'July','August','September','October','November','December'];

export const uid = (prefix = 't') =>
  prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

export const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

export const monthOf = (iso) => (iso || '').slice(0, 7);

export const monthKey = (year, monthIndex) =>
  year + '-' + String(monthIndex + 1).padStart(2, '0');

export const shiftMonth = (key, delta) => {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKey(d.getFullYear(), d.getMonth());
};

export const monthLabel = (key, short) => {
  const [y, m] = key.split('-').map(Number);
  const name = MONTH_NAMES[m - 1] || '';
  return (short ? name.slice(0, 3) : name) + ' ' + y;
};

// Money is integer cents everywhere inside the ledger; only the screen sees dollars.
export const toCents = (value) => Math.round(Number(String(value).replace(/[^0-9.-]/g, '')) * 100) || 0;
export const fromCents = (cents) => (Math.round(cents) / 100).toFixed(2);
export const money = (cents, currency = 'USD') => {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents) / 100;
  try {
    return sign + abs.toLocaleString('en-US', { style: 'currency', currency, maximumFractionDigits: 2 });
  } catch {
    return sign + '$' + abs.toFixed(2);
  }
};
export const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

const EMPTY = () => ({
  version: SCHEMA,
  currency: 'USD',
  transactions: [],
  categories: [],
  budgets: {},
  goals: [],
  bills: [],
  sample: false
});

let state = EMPTY();
let currentMonth = monthOf(today());
const listeners = new Set();

export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => fn(state));

export const getState = () => state;
export const getMonth = () => currentMonth;
export const setMonth = (key) => { currentMonth = key; emit(); };

export const load = () => {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.transactions)) return false;
    state = { ...EMPTY(), ...parsed, version: SCHEMA };
    return true;
  } catch {
    return false;
  }
};

export const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
};

const commit = () => { save(); emit(); };

export const replaceState = (next, { sample = false } = {}) => {
  if (!next || !Array.isArray(next.transactions) || !Array.isArray(next.categories)) {
    throw new Error('That file is not a Hearth Ledger export: it has no transactions and categories lists.');
  }
  state = { ...EMPTY(), ...next, sample, version: SCHEMA };
  commit();
};

export const loadSample = (build) => {
  state = { ...build(), version: SCHEMA, sample: true };
  commit();
};

export const clearAll = () => {
  state = EMPTY();
  commit();
};

/* ---------- categories ---------- */

export const categoryOf = (id) => state.categories.find((c) => c.id === id);
export const categoriesOf = (kind) => state.categories.filter((c) => c.kind === kind);

export const addCategory = ({ name, kind }) => {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Give the category a name.');
  const palette = ['#b0512f', '#4f6f52', '#8a6d3b', '#5b6f8a', '#7a4f6b', '#3f6b62', '#a3663a', '#6b5a4a'];
  const cat = {
    id: uid('c'),
    name: clean,
    kind: kind === 'income' ? 'income' : 'expense',
    color: palette[state.categories.length % palette.length]
  };
  state.categories.push(cat);
  commit();
  return cat;
};

export const renameCategory = (id, name) => {
  const cat = categoryOf(id);
  if (!cat) return;
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Give the category a name.');
  cat.name = clean;
  commit();
};

export const deleteCategory = (id) => {
  if (state.transactions.some((t) => t.categoryId === id)) {
    throw new Error('Move or delete that category\'s transactions first: they would be left without a home.');
  }
  state.categories = state.categories.filter((c) => c.id !== id);
  Object.values(state.budgets).forEach((m) => { delete m[id]; });
  commit();
};

/* ---------- transactions ---------- */

export const addTransaction = (input) => {
  const amount = Math.abs(Number(input.amount) || 0);
  if (!amount) throw new Error('Enter an amount above zero.');
  if (!input.date) throw new Error('Pick the date it happened.');
  const cat = categoryOf(input.categoryId);
  if (!cat) throw new Error('Pick a category.');
  const tx = {
    id: uid('t'),
    date: input.date,
    type: cat.kind === 'income' ? 'income' : 'expense',
    amount,
    categoryId: cat.id,
    note: String(input.note || '').trim().slice(0, 120),
    recurring: Boolean(input.recurring)
  };
  state.transactions.push(tx);
  commit();
  return tx;
};

export const updateTransaction = (id, input) => {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) throw new Error('That transaction is gone.');
  const amount = Math.abs(Number(input.amount) || 0);
  if (!amount) throw new Error('Enter an amount above zero.');
  const cat = categoryOf(input.categoryId);
  if (!cat) throw new Error('Pick a category.');
  tx.amount = amount;
  tx.date = input.date || tx.date;
  tx.categoryId = cat.id;
  tx.type = cat.kind === 'income' ? 'income' : 'expense';
  tx.note = String(input.note || '').trim().slice(0, 120);
  commit();
  return tx;
};

export const deleteTransaction = (id) => {
  state.transactions = state.transactions.filter((t) => t.id !== id);
  commit();
};

/* ---------- months ---------- */

export const txInMonth = (month) => state.transactions.filter((t) => monthOf(t.date) === month);

export const totals = (month) => {
  const rows = txInMonth(month);
  let income = 0, spending = 0;
  for (const t of rows) {
    if (t.type === 'income') income += t.amount;
    else spending += t.amount;
  }
  const balance = income - spending;
  const savingsRate = income > 0 ? Math.round((balance / income) * 100) : 0;
  return { income, spending, balance, savingsRate, count: rows.length };
};

export const spendByCategory = (month) => {
  const map = new Map();
  for (const t of txInMonth(month)) {
    if (t.type !== 'expense') continue;
    map.set(t.categoryId, (map.get(t.categoryId) || 0) + t.amount);
  }
  return [...map.entries()]
    .map(([categoryId, amount]) => ({ category: categoryOf(categoryId), amount }))
    .filter((r) => r.category)
    .sort((a, b) => b.amount - a.amount);
};

export const monthsAround = (center, back = 5, forward = 0) => {
  const out = [];
  for (let i = -back; i <= forward; i++) out.push(shiftMonth(center, i));
  return out;
};

/* ---------- budgets ---------- */

export const budgetFor = (month, categoryId) => {
  const m = state.budgets[month];
  return m && Number.isFinite(m[categoryId]) ? m[categoryId] : 0;
};

export const setBudget = (month, categoryId, cents) => {
  if (!state.budgets[month]) state.budgets[month] = {};
  state.budgets[month][categoryId] = Math.max(0, Math.round(cents));
  commit();
};

export const rejectOverBudget = (month, categoryId, cents, txId) => {
  const spent = txInMonth(month)
    .filter((t) => t.type === 'expense' && t.categoryId === categoryId && t.id !== txId)
    .reduce((s, t) => s + t.amount, 0);
  const limit = budgetFor(month, categoryId);
  return limit > 0 ? spent + cents > limit : false;
};

/* ---------- goals ---------- */

export const addGoal = ({ name, target, saved = 0 }) => {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Name the goal.');
  if (!(target > 0)) throw new Error('A goal needs a target above zero.');
  const goal = { id: uid('g'), name: clean, target: Math.round(target), saved: Math.round(saved) };
  state.goals.push(goal);
  commit();
  return goal;
};

export const contribute = (id, cents) => {
  const goal = state.goals.find((g) => g.id === id);
  if (!goal) throw new Error('That goal is gone.');
  goal.saved = Math.max(0, Math.min(goal.target, goal.saved + Math.round(cents)));
  commit();
  return goal;
};

export const deleteGoal = (id) => {
  state.goals = state.goals.filter((g) => g.id !== id);
  commit();
};

/* ---------- bills ---------- */

export const addBill = ({ name, amount, day, categoryId }) => {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Name the bill.');
  if (!(amount > 0)) throw new Error('A bill needs an amount above zero.');
  const bill = {
    id: uid('b'),
    name: clean,
    amount: Math.round(amount),
    day: Math.min(28, Math.max(1, Math.round(day) || 1)),
    categoryId: categoryId || (categoriesOf('expense')[0] || {}).id,
    posted: {}
  };
  state.bills.push(bill);
  commit();
  return bill;
};

export const deleteBill = (id) => {
  state.bills = state.bills.filter((b) => b.id !== id);
  commit();
};

export const postBill = (id, month) => {
  const bill = state.bills.find((b) => b.id === id);
  if (!bill) throw new Error('That bill is gone.');
  bill.posted = bill.posted || {};
  if (bill.posted[month]) throw new Error('That bill is already in ' + monthLabel(month) + '.');
  const [y, m] = month.split('-').map(Number);
  const day = String(Math.min(bill.day, 28)).padStart(2, '0');
  state.transactions.push({
    id: uid('t'),
    date: y + '-' + String(m).padStart(2, '0') + '-' + day,
    type: 'expense',
    amount: bill.amount,
    categoryId: bill.categoryId,
    note: bill.name + ' (recurring)',
    recurring: true
  });
  bill.posted[month] = true;
  commit();
};

export const isPosted = (bill, month) => Boolean(bill.posted && bill.posted[month]);

/* ---------- export / import ---------- */

export const exportJSON = () => JSON.stringify({
  format: 'hearth-ledger/v1',
  exportedAt: new Date().toISOString(),
  ...state
}, null, 2);

export const parseImport = (text) => {
  const parsed = JSON.parse(text);
  const data = parsed && parsed.format && parsed.transactions ? parsed : parsed;
  if (!data || !Array.isArray(data.transactions) || !Array.isArray(data.categories)) {
    throw new Error('That file is not a Hearth Ledger export.');
  }
  return data;
};

// sample-data.js — a plausible household month, so the first visit has something
// to read. Every figure here is invented: the screens label it as sample data
// and one button clears it, leaving an empty ledger.

import { monthOf, today, shiftMonth, monthKey } from './store.js';

const CATS = [
  { id: 'c-pay', name: 'Salary', kind: 'income', color: '#4f6f52' },
  { id: 'c-side', name: 'Side work', kind: 'income', color: '#3f6b62' },
  { id: 'c-rent', name: 'Rent', kind: 'expense', color: '#b0512f' },
  { id: 'c-food', name: 'Groceries', kind: 'expense', color: '#a3663a' },
  { id: 'c-util', name: 'Utilities', kind: 'expense', color: '#8a6d3b' },
  { id: 'c-travel', name: 'Transport', kind: 'expense', color: '#5b6f8a' },
  { id: 'c-care', name: 'Childcare', kind: 'expense', color: '#7a4f6b' },
  { id: 'c-health', name: 'Health', kind: 'expense', color: '#3f6b62' },
  { id: 'c-fun', name: 'Eating out & fun', kind: 'expense', color: '#6b5a4a' }
];

const BUDGETS = {
  'c-rent': 185000, 'c-food': 62000, 'c-util': 24000, 'c-travel': 18000,
  'c-care': 45000, 'c-health': 12000, 'c-fun': 22000
};

// A month's transactions, written as [day, categoryId, dollars, note].
const MONTH_PLAN = [
  [1, 'c-rent', 1850, 'Rent — Alder Street flat'],
  [1, 'c-pay', 3120.44, 'Paycheque — Northgate Clinic'],
  [2, 'c-util', 96.2, 'Electricity'],
  [2, 'c-util', 58.4, 'Water & sewer'],
  [3, 'c-food', 84.17, 'Groceries — Saturday shop'],
  [4, 'c-care', 240, 'After-school club, week 1'],
  [5, 'c-travel', 62.5, 'Fuel'],
  [6, 'c-food', 41.9, 'Groceries — top-up'],
  [7, 'c-fun', 38.5, 'Pizza night'],
  [8, 'c-food', 96.32, 'Groceries — Saturday shop'],
  [9, 'c-health', 24, 'Pharmacy — inhaler refill'],
  [10, 'c-pay', 3120.44, 'Paycheque — Northgate Clinic'],
  [11, 'c-care', 240, 'After-school club, week 2'],
  [12, 'c-food', 78.6, 'Groceries — Saturday shop'],
  [13, 'c-travel', 48, 'Bus & train top-up'],
  [14, 'c-util', 74.9, 'Internet & phone'],
  [15, 'c-side', 420, 'Weekend bookkeeping client'],
  [16, 'c-food', 88.24, 'Groceries — Saturday shop'],
  [17, 'c-fun', 52, 'Cinema and burgers'],
  [18, 'c-care', 240, 'After-school club, week 3'],
  [19, 'c-food', 63.75, 'Groceries — Saturday shop'],
  [20, 'c-travel', 55.2, 'Fuel'],
  [21, 'c-health', 18, 'Pharmacy'],
  [22, 'c-food', 91.4, 'Groceries — Saturday shop'],
  [23, 'c-fun', 29.9, 'Swimming with the kids'],
  [24, 'c-util', 41.15, 'Gas bill'],
  [25, 'c-care', 240, 'After-school club, week 4'],
  [25, 'c-rent', 68, 'Renters insurance'],
  [26, 'c-food', 31.2, 'Bakery & market']
];

// The months before this one run a little cheaper on food and fun, so the trend
// chart has something honest to show.
const DRIFT = [0.94, 1.02, 0.97, 1.06, 0.99];

// One-off things a household meets a few times a year, keyed by how many months
// back they happened: [day, categoryId, dollars, note].
const EXTRAS = {
  5: [[8, 'c-travel', 620, 'Car: new tyres and brakes'], [14, 'c-side', 95, 'Friday market stall']],
  4: [[20, 'c-fun', 780, 'Long weekend away'], [21, 'c-travel', 96, 'Ferry and petrol'], [5, 'c-care', -240, 'No club in the holidays']],
  3: [[11, 'c-health', 180, 'Dentist — two fillings'], [2, 'c-side', 260, 'Garden clearance job']],
  2: [[3, 'c-care', 210, 'School shoes and supplies'], [1, 'c-pay', 900, 'Annual bonus'], [19, 'c-util', 62, 'First heating bill']],
  1: [[6, 'c-travel', 145, 'Bike service and lock'], [23, 'c-util', 74, 'Heating, colder week'], [9, 'c-side', 0, '']]
};

export const buildSample = () => {
  const thisMonth = monthOf(today());
  const transactions = [];
  let n = 0;

  const push = (month, day, categoryId, dollars, note, recurring) => {
    const [y, m] = month.split('-').map(Number);
    const d = String(Math.min(day, 28)).padStart(2, '0');
    transactions.push({
      id: 'sample-t' + (++n),
      date: y + '-' + String(m).padStart(2, '0') + '-' + d,
      type: categoryId === 'c-pay' || categoryId === 'c-side' ? 'income' : 'expense',
      amount: Math.round(dollars * 100),
      categoryId,
      note,
      recurring: Boolean(recurring)
    });
  };

  for (let back = 5; back >= 0; back--) {
    const month = shiftMonth(thisMonth, -back);
    const drift = back === 0 ? 1 : DRIFT[5 - back] || 1;
    for (const [day, categoryId, dollars, note] of MONTH_PLAN) {
      const variable = ['c-food', 'c-fun', 'c-travel'].includes(categoryId);
      const amount = variable ? dollars * drift : dollars;
      push(month, day, categoryId, amount, note, ['c-rent', 'c-util', 'c-care'].includes(categoryId));
    }
    for (const [day, categoryId, dollars, note] of EXTRAS[back] || []) {
      if (!dollars) continue;
      // a negative extra withdraws the plan line it names (a month with no club)
      if (dollars < 0) {
        const drop = transactions.findIndex((t) => t.categoryId === categoryId && t.date.slice(0, 7) === month && t.amount === -dollars * 100);
        if (drop >= 0) transactions.splice(drop, 1);
        continue;
      }
      push(month, day, categoryId, dollars, note, false);
    }
  }

  const budgets = {};
  for (let back = 0; back <= 2; back++) {
    const month = shiftMonth(thisMonth, -back);
    budgets[month] = { ...BUDGETS };
  }

  return {
    currency: 'USD',
    transactions,
    categories: CATS.map((c) => ({ ...c })),
    budgets,
    goals: [
      { id: 'g-emergency', name: 'Three months of bills', target: 900000, saved: 512400 },
      { id: 'g-bike', name: 'Winter bike for Ada', target: 38000, saved: 21400 },
      { id: 'g-holiday', name: 'August week by the coast', target: 160000, saved: 120500 }
    ],
    bills: [
      { id: 'b-rent', name: 'Rent — Alder Street flat', amount: 185000, day: 1, categoryId: 'c-rent', posted: {} },
      { id: 'b-electric', name: 'Electricity', amount: 9620, day: 2, categoryId: 'c-util', posted: {} },
      { id: 'b-internet', name: 'Internet & phone', amount: 7490, day: 14, categoryId: 'c-util', posted: {} },
      { id: 'b-club', name: 'After-school club', amount: 24000, day: 4, categoryId: 'c-care', posted: {} },
      { id: 'b-insurance', name: 'Renters insurance', amount: 6800, day: 25, categoryId: 'c-rent', posted: {} }
    ],
    sample: true,
    monthKey: thisMonth
  };
};

export const SAMPLE_BUDGETS = BUDGETS;
export const SAMPLE_CATEGORIES = CATS;
export const nextMonthKey = () => shiftMonth(monthOf(today()), 1);

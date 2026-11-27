// app.js — the shell: one route at a time, the month in the rail, and the
// first visit's sample month. Each screen is a module loaded when it is first
// opened, so the first load stays small.

import { load, loadSample, getMonth, setMonth, shiftMonth, monthLabel, today, monthOf, subscribe, totals } from './store.js';
import { buildSample } from './sample.js';

const ROUTES = {
  overview: () => import('./views/overview.js'),
  transactions: () => import('./views/transactions.js'),
  budgets: () => import('./views/budgets.js'),
  goals: () => import('./views/goals.js'),
  bills: () => import('./views/bills.js'),
  data: () => import('./views/data.js')
};

const main = document.getElementById('view');
const monthName = document.getElementById('month-name');
const monthSub = document.getElementById('month-sub');
const storageNote = document.getElementById('storage-note');

let current = 'overview';
let viewModule = null;

const parseHash = () => {
  const raw = (location.hash || '#/overview').replace(/^#\/?/, '');
  const [name, query] = raw.split('?');
  const route = ROUTES[name] ? name : 'overview';
  return { route, params: new URLSearchParams(query || '') };
};

const paintChrome = () => {
  const month = getMonth();
  monthName.textContent = monthLabel(month);
  const t = totals(month);
  monthSub.textContent = t.count ? t.count + ' entries · ' + (month === monthOf(today()) ? 'this month' : 'archived') : 'nothing yet';
  document.querySelectorAll('.nav a').forEach((a) => {
    if (a.dataset.nav === current) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = (viewModule && viewModule.title ? viewModule.title + ' · ' : '') + 'Hearth Ledger';
};

const ctx = {
  refresh: () => render(true),
  rerenderList: () => {
    const q = document.querySelector('#filter-q');
    const value = q ? q.value : '';
    render(true);
    const next = document.querySelector('#filter-q');
    if (next) { next.value = value; next.focus(); next.setSelectionRange(value.length, value.length); }
  }
};

const render = async (keepScroll) => {
  const { route, params } = parseHash();
  current = route;
  // A module is fetched once per visit: the browser keeps the module record, so
  // this awaits a resolved promise on every later render.
  viewModule = await ROUTES[route]();
  paintChrome();
  const y = window.scrollY;
  // Each render gets its own container, so the listeners a screen binds on its
  // root go away with the nodes they belong to instead of stacking up.
  const host = document.createElement('div');
  main.replaceChildren(host);
  viewModule.render(host, ctx);
  if (keepScroll) window.scrollTo(0, y); else window.scrollTo(0, 0);
  if (params.get('new')) {
    const first = host.querySelector('[data-testid="input-amount"], [data-testid="input-goal-name"], [data-testid="input-bill-name"]');
    if (first) first.focus();
  }
};

const boot = async () => {
  const had = load();
  if (!had) {
    loadSample(buildSample);
  }
  setMonth(monthOf(today()));
  try {
    const raw = localStorage.getItem('hearth-ledger/v1') || '';
    storageNote.textContent = raw ? 'Saved on this device · ' + (new Blob([raw]).size / 1024).toFixed(1) + ' kB' : 'Saved on this device only.';
  } catch { /* storage may be blocked; the ledger still works for this visit */ }

  document.getElementById('prev-month').addEventListener('click', () => { setMonth(shiftMonth(getMonth(), -1)); render(false); });
  document.getElementById('next-month').addEventListener('click', () => { setMonth(shiftMonth(getMonth(), 1)); render(false); });

  window.addEventListener('hashchange', () => render(false));
  subscribe(() => paintChrome());
  await render(false);
};

boot();

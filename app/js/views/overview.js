// views/overview.js — the month on one page: what came in, what went out, what
// is left, and where the household stands against its own limits.

import {
  getState, getMonth, totals, spendByCategory, budgetFor, categoriesOf, money, pct,
  monthLabel, monthsAround, txInMonth, isPosted, categoryOf
} from '../store.js';
import { barChart, donutChart, trendChart, meter } from '../charts.js';
import { esc, dayLabel, daysLeft, sampleBanner } from '../ui.js';

export const title = 'Overview';

const statCard = (cls, label, value, hint, neg) => `
  <article class="stat ${cls}">
    <span class="label">${esc(label)}</span>
    <span class="figure ${neg ? 'neg' : ''}">${esc(value)}</span>
    <span class="hint">${hint}</span>
  </article>`;

export const render = (root, ctx) => {
  const state = getState();
  const month = getMonth();
  const t = totals(month);
  const byCat = spendByCategory(month);

  const expenseCats = categoriesOf('expense');
  const budgetRows = expenseCats
    .map((cat) => {
      const limit = budgetFor(month, cat.id);
      const spent = txInMonth(month)
        .filter((x) => x.type === 'expense' && x.categoryId === cat.id)
        .reduce((s, x) => s + x.amount, 0);
      return { cat, limit, spent };
    })
    .filter((r) => r.limit > 0 || r.spent > 0)
    .sort((a, b) => (b.spent / (b.limit || 1)) - (a.spent / (a.limit || 1)))
    .slice(0, 5);

  const budgetTotal = budgetRows.reduce((s, r) => s + r.limit, 0);
  const budgetSpent = budgetRows.reduce((s, r) => s + r.spent, 0);

  const recent = txInMonth(month)
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 6);

  const months = monthsAround(month, 5, 0);
  const series = months.map((m) => totals(m));

  const dueBills = state.bills
    .slice()
    .sort((a, b) => a.day - b.day)
    .slice(0, 4);

  const goalTop = state.goals.slice(0, 3);

  const left = daysLeft(month);

  root.innerHTML = `
    <header class="page-head">
      <div>
        <span class="eyebrow">${esc(monthLabel(month))}</span>
        <h1>${esc(monthLabel(month))} at a glance</h1>
        <p class="lede">What the household earned, what it spent, and what is left before ${left === 0 ? 'the month closes' : left + ' more days'}. Every figure below is yours, kept on this device.</p>
      </div>
      <div class="actions">
        <a class="btn clay" href="#/transactions?new=expense">Record an expense</a>
        <a class="btn secondary" href="#/budgets">Set a limit</a>
      </div>
    </header>

    ${sampleBanner(state)}

    <section class="stats" aria-label="This month's totals">
      ${statCard('income', 'Income', money(t.income), t.count + ' entries this month')}
      ${statCard('spend', 'Spending', money(t.spending), pct(t.spending, Math.max(t.income, 1)) + '% of income')}
      ${statCard('balance', 'Left over', money(t.balance), t.balance >= 0 ? 'what the month kept' : 'over what came in', t.balance < 0)}
      ${statCard('saved', 'Saved so far', money(state.goals.reduce((s, g) => s + g.saved, 0)), 'across ' + state.goals.length + ' goals')}
    </section>

    <div class="split">
      <div>
      <section class="card">
        <div class="card-head">
          <h2>Where the money went</h2>
          <p>${esc(money(t.spending))} spent in ${esc(monthLabel(month))}</p>
        </div>
        ${barChart({ rows: byCat, currency: state.currency })}
        <p class="small muted">Bars are drawn from this month's expense entries only. Hover or tap a bar for the exact figure.</p>
      </section>
      <section class="card">
        <div class="card-head">
          <h2>Six months, side by side</h2>
          <p>Income against spending</p>
        </div>
        ${trendChart({
          months: months.map((m) => monthLabel(m, true).replace(' 20', " '")),
          income: series.map((s) => s.income),
          spending: series.map((s) => s.spending),
          currency: state.currency
        })}
      </section>
      </div>

      <section class="card">
        <div class="card-head">
          <h2>Limits watch</h2>
          <p><a href="#/budgets">All budgets</a></p>
        </div>
        ${budgetRows.length ? `<div class="rows">${budgetRows.map((r) => `
          <div class="row mini" data-testid="budget-row" data-id="${esc(r.cat.id)}">
            <div class="name">${esc(r.cat.name)} <small>${r.limit ? 'limit ' + esc(money(r.limit)) : 'no limit set'}</small></div>
            <div class="amount">${esc(money(r.spent))}</div>
            ${r.limit ? meter(r.spent, r.limit, { label: r.cat.name + ' budget used' }) : ''}
          </div>`).join('')}</div>` : '<p class="empty">Set a limit on a category and it shows here.</p>'}
        <hr class="rule">
        <p class="small">${budgetTotal ? `${esc(money(budgetSpent))} spent of ${esc(money(budgetTotal))} planned, ${pct(budgetSpent, budgetTotal)}% of the month's limits.` : 'No limits set for this month yet.'}</p>
        ${donutChart({ parts: budgetRows.filter((r) => r.limit > 0).map((r) => ({ label: r.cat.name, value: r.limit, color: r.cat.color })), total: budgetTotal, spent: budgetSpent, currency: state.currency })}
      </section>
    </div>

    <div class="cols-2 grid">
      <section class="card">
        <div class="card-head">
          <h2>Latest entries</h2>
          <p><a href="#/transactions">See all ${t.count}</a></p>
        </div>
        ${recent.length ? `<div class="table-wrap"><table>
          <thead><tr><th>When</th><th>What</th><th class="num">Amount</th></tr></thead>
          <tbody>${recent.map((x) => `<tr>
            <td class="muted">${esc(dayLabel(x.date))}</td>
            <td>${esc(x.note || (categoryOf(x.categoryId) || {}).name || 'Entry')}<br><span class="chip"><span class="swatch" style="background:${esc((categoryOf(x.categoryId) || {}).color || '#999')}"></span>${esc((categoryOf(x.categoryId) || {}).name || 'Uncategorised')}</span></td>
            <td class="num ${x.type === 'income' ? 'income' : 'expense'}">${x.type === 'income' ? '+' : '−'}${esc(money(x.amount))}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="empty">No entries in this month yet. <a href="#/transactions?new=expense">Record the first one</a>.</p>'}
      </section>

      <section class="card">
        <div class="card-head">
          <h2>Bills this month</h2>
          <p><a href="#/bills">Manage</a></p>
        </div>
        ${dueBills.length ? `<div class="rows">${dueBills.map((b) => `
          <div class="row bill" data-testid="bill-row" data-id="${esc(b.id)}">
            <div class="name">${esc(b.name)}<small>due the ${b.day}th</small></div>
            <div class="amount">${esc(money(b.amount))}</div>
            <div>${isPosted(b, month) ? '<span class="chip">Posted</span>' : '<span class="small muted">Not yet</span>'}</div>
          </div>`).join('')}</div>` : '<p class="empty">No recurring bills yet. <a href="#/bills">Add the rent, the internet, the club</a>.</p>'}
        <hr class="rule">
        <h3>Savings goals</h3>
        ${goalTop.length ? goalTop.map((g) => `
          <div style="margin-top:10px">
            <div class="small" style="display:flex;justify-content:space-between;gap:8px"><strong>${esc(g.name)}</strong><span class="muted">${esc(money(g.saved))} / ${esc(money(g.target))}</span></div>
            ${meter(g.saved, g.target, { testid: 'goal-progress', label: g.name + ' saved' })}
          </div>`).join('') : '<p class="empty">No goals yet. <a href="#/goals">Start one</a>.</p>'}
      </section>
    </div>
  `;
};

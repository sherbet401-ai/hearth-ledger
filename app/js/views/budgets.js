// views/budgets.js — a limit per category per month, and how far the month has
// gone against it. Setting one here changes nothing about what was spent; it
// only gives the spending a line to be measured against.

import {
  getState, getMonth, categoriesOf, budgetFor, setBudget, spendByCategory,
  txInMonth, money, pct, monthLabel, shiftMonth, toCents
} from '../store.js';
import { meter, donutChart } from '../charts.js';
import { esc, toast, on } from '../ui.js';

export const title = 'Budgets';

export const render = (root, ctx) => {
  const state = getState();
  const month = getMonth();
  const cats = categoriesOf('expense');
  const spentMap = new Map(spendByCategory(month).map((r) => [r.category.id, r.amount]));

  const rows = cats.map((cat) => ({
    cat,
    limit: budgetFor(month, cat.id),
    spent: spentMap.get(cat.id) || 0
  })).sort((a, b) => b.limit - a.limit || b.spent - a.spent);

  const totalLimit = rows.reduce((s, r) => s + r.limit, 0);
  const totalSpent = rows.reduce((s, r) => s + r.spent, 0);
  const over = rows.filter((r) => r.limit > 0 && r.spent > r.limit);
  const left = totalLimit - totalSpent;
  const lastMonth = shiftMonth(month, -1);
  const lastTotal = cats.reduce((s, c) => s + budgetFor(lastMonth, c.id), 0);

  root.innerHTML = `
    <header class="page-head">
      <div>
        <span class="eyebrow">${esc(monthLabel(month))} · limits</span>
        <h1>Budgets</h1>
        <p class="lede">A limit is a promise to yourself, not a lock on the card. Set what each part of the month may cost, and watch the bars fill as the entries come in.</p>
      </div>
      <div class="actions">
        ${lastTotal ? `<button class="btn secondary" type="button" id="copy-limits" data-testid="btn-copy-limits">Copy ${esc(monthLabel(lastMonth, true))} limits</button>` : ''}
        <a class="btn secondary" href="#/transactions?new=expense">Record an expense</a>
      </div>
    </header>

    <section class="stats" aria-label="Budget totals">
      <article class="stat balance"><span class="label">Planned</span><span class="figure">${esc(money(totalLimit))}</span><span class="hint">across ${rows.filter((r) => r.limit > 0).length} limits</span></article>
      <article class="stat spend"><span class="label">Spent</span><span class="figure">${esc(money(totalSpent))}</span><span class="hint">${totalLimit ? pct(totalSpent, totalLimit) + '% of the plan' : 'no plan yet'}</span></article>
      <article class="stat ${left < 0 ? 'balance' : 'saved'}"><span class="label">${left < 0 ? 'Over plan' : 'Left in plan'}</span><span class="figure ${left < 0 ? 'neg' : ''}">${esc(money(Math.abs(left)))}</span><span class="hint">${over.length ? over.length + ' categories over' : 'nothing over its limit'}</span></article>
      <article class="stat income"><span class="label">Limits set</span><span class="figure">${rows.filter((r) => r.limit > 0).length}<small style="font-size:1rem"> / ${cats.length}</small></span><span class="hint">categories with a limit</span></article>
    </section>

    <div class="split">
      <section class="card">
        <div class="card-head">
          <h2>Limits for ${esc(monthLabel(month))}</h2>
          <p>Type an amount; it saves as you leave the field.</p>
        </div>
        <div class="rows">
          ${rows.map(({ cat, limit, spent }) => {
            const share = limit > 0 ? spent / limit : 0;
            return `<div class="row budget" data-testid="budget-row" data-id="${esc(cat.id)}">
              <div class="name"><span data-testid="budget-name">${esc(cat.name)}</span><small>${esc(money(spent))} spent</small></div>
              <label class="field"><span class="muted small">Limit</span>
                <input type="number" min="0" step="1" data-testid="budget-input" data-id="${esc(cat.id)}"
                  value="${limit ? (limit / 100).toFixed(0) : ''}" placeholder="0" aria-label="Monthly limit for ${esc(cat.name)}">
              </label>
              <div>
                ${limit ? meter(spent, limit, { label: cat.name + ' budget used' }) : '<span class="small muted">No limit yet</span>'}
                <span class="small ${share > 1 ? 'over-flag' : 'muted'}" data-testid="${share > 1 ? 'budget-over' : 'budget-note'}">
                  ${limit ? (share > 1 ? esc(money(spent - limit)) + ' over the limit' : esc(money(limit - spent)) + ' left · ' + Math.round(share * 100) + '% used') : 'Set one to track this category'}
                </span>
              </div>
              <div style="text-align:right">
                <div class="amount">${limit ? esc(money(limit)) : '—'}</div>
                ${limit ? `<button class="btn secondary small" type="button" data-testid="btn-clear-budget" data-id="${esc(cat.id)}" style="margin-top:6px">Clear</button>` : ''}
              </div>
            </div>`;
          }).join('')}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>The shape of the month</h2></div>
        ${donutChart({
          parts: rows.filter((r) => r.limit > 0).map((r) => ({ label: r.cat.name, value: r.limit, color: r.cat.color })),
          total: totalLimit,
          spent: totalSpent,
          currency: state.currency
        })}
        <div class="legend">
          ${rows.filter((r) => r.limit > 0).map((r) => `<span><i style="background:${esc(r.cat.color)}"></i>${esc(r.cat.name)} ${esc(money(r.limit))}</span>`).join('')}
        </div>
        <hr class="rule">
        <p class="small muted">The ring is your plan; the number in the middle is how much of it is spent. A category with no limit still counts in your spending totals.</p>
        ${over.length ? `<p class="over-flag">${over.map((r) => esc(r.cat.name)).join(', ')} ${over.length === 1 ? 'is' : 'are'} past the limit this month.</p>` : ''}
      </section>
    </div>
  `;

  on(root, '[data-testid="budget-input"]', 'change', (e, el) => {
    try {
      setBudget(month, el.dataset.id, toCents(el.value || 0));
      toast('Limit saved.');
      ctx.refresh();
    } catch (err) { toast(err.message); }
  });

  on(root, '[data-testid="btn-clear-budget"]', 'click', (e, el) => {
    setBudget(month, el.dataset.id, 0);
    toast('Limit cleared.');
    ctx.refresh();
  });

  const copy = root.querySelector('#copy-limits');
  if (copy) {
    copy.addEventListener('click', () => {
      for (const cat of cats) {
        const previous = budgetFor(lastMonth, cat.id);
        if (previous) setBudget(month, cat.id, previous);
      }
      toast('Copied last month\'s limits.');
      ctx.refresh();
    });
  }
};

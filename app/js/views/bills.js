// views/bills.js — the standing orders of a household: rent, the club, the
// internet. Each is a template you post into the month with one press, so a
// regular bill is never typed in twice.

import {
  getState, getMonth, addBill, deleteBill, postBill, isPosted, categoriesOf,
  categoryOf, money, categoryOf as catById, monthLabel, toCents
} from '../store.js';
import { esc, toast, on } from '../ui.js';

export const title = 'Bills';

export const render = (root, ctx) => {
  const state = getState();
  const month = getMonth();
  const bills = state.bills.slice().sort((a, b) => a.day - b.day);
  const monthly = bills.reduce((s, b) => s + b.amount, 0);
  const postedSum = bills.filter((b) => isPosted(b, month)).reduce((s, b) => s + b.amount, 0);
  const pending = bills.filter((b) => !isPosted(b, month));

  root.innerHTML = `
    <header class="page-head">
      <div>
        <span class="eyebrow">${esc(monthLabel(month))} · recurring</span>
        <h1>Recurring bills</h1>
        <p class="lede">The bills that come round every month. Post one and it lands in the ledger on its day, filed under its category, so the month stays honest without you retyping it.</p>
      </div>
      <div class="actions"><a class="btn secondary" href="#/transactions">Open the ledger</a></div>
    </header>

    <section class="stats" aria-label="Bills this month">
      <article class="stat spend"><span class="label">Bills each month</span><span class="figure">${esc(money(monthly))}</span><span class="hint">${bills.length} recurring bills</span></article>
      <article class="stat income"><span class="label">Posted this month</span><span class="figure">${esc(money(postedSum))}</span><span class="hint">${bills.length - pending.length} of ${bills.length} done</span></article>
      <article class="stat balance"><span class="label">Still to post</span><span class="figure">${esc(money(pending.reduce((s, b) => s + b.amount, 0)))}</span><span class="hint">${pending.length} left this month</span></article>
      <article class="stat saved"><span class="label">Share of spending</span><span class="figure">${(() => {
        const total = state.transactions.filter((t) => t.type === 'expense' && t.date.slice(0, 7) === month).reduce((s, t) => s + t.amount, 0);
        return total ? Math.round((postedSum / total) * 100) + '%' : '—';
      })()}</span><span class="hint">recurring bills against all spending</span></article>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Add a bill</h2>
        <p>It repeats monthly; nothing is charged automatically.</p>
      </div>
      <form class="form-grid" id="bill-form" novalidate>
        <label class="field" style="grid-column:span 2"><span>What is it?</span>
          <input type="text" name="bill-name" data-testid="input-bill-name" maxlength="60" placeholder="Rent, internet, the club…">
        </label>
        <label class="field"><span>Amount</span>
          <input type="number" name="bill-amount" data-testid="input-bill-amount" min="1" step="1" placeholder="74.90">
        </label>
        <label class="field"><span>Day of month</span>
          <input type="number" name="bill-day" data-testid="input-bill-day" min="1" max="28" step="1" value="1">
        </label>
        <label class="field"><span>Category</span>
          <select name="bill-category">
            ${categoriesOf('expense').map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
          </select>
        </label>
        <button class="btn clay" type="submit" data-testid="btn-add-bill">Add bill</button>
      </form>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>The month's bills</h2>
        <p>${esc(monthLabel(month))}</p>
      </div>
      ${bills.length ? `<div class="rows">
        ${bills.map((b) => {
          const cat = catById(b.categoryId) || { name: 'Uncategorised', color: '#999' };
          const posted = isPosted(b, month);
          return `<div class="row bill" data-testid="bill-row" data-id="${esc(b.id)}">
            <div class="name"><span data-testid="bill-name">${esc(b.name)}</span><small>the ${b.day}th · <span class="chip"><span class="swatch" style="background:${esc(cat.color)}"></span>${esc(cat.name)}</span></small></div>
            <div class="amount">${esc(money(b.amount))}</div>
            <div>${posted ? '<span class="chip">Posted</span>' : '<span class="small muted">Waiting</span>'}</div>
            <div class="small muted">${posted ? 'In this month\'s ledger' : 'Press post to file it'}</div>
            <div class="actions">
              <button class="btn secondary small" type="button" data-testid="btn-post-bill" data-id="${esc(b.id)}" ${posted ? 'disabled' : ''}>Post to ledger</button>
              <button class="btn danger small" type="button" data-testid="btn-delete-bill" data-id="${esc(b.id)}">Delete</button>
            </div>
          </div>`;
        }).join('')}
      </div>` : '<p class="empty">No recurring bills yet. Rent and the internet are the usual first two.</p>'}
    </section>
  `;

  const billForm = root.querySelector('#bill-form');
  billForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(billForm);
    try {
      addBill({
        name: data.get('bill-name'),
        amount: Math.round(Number(data.get('bill-amount')) * 100),
        day: Number(data.get('bill-day')),
        categoryId: String(data.get('bill-category') || '')
      });
      toast('Bill added.');
      ctx.refresh();
    } catch (err) { toast(err.message); }
  });

  on(root, '[data-testid="btn-post-bill"]', 'click', (e, el) => {
    try {
      postBill(el.dataset.id, month);
      toast('Posted to the ledger.');
      ctx.refresh();
    } catch (err) { toast(err.message); }
  });

  on(root, '[data-testid="btn-delete-bill"]', 'click', (e, el) => {
    const bill = getState().bills.find((b) => b.id === el.dataset.id);
    if (!bill) return;
    if (!window.confirm('Delete the recurring bill "' + bill.name + '"? Entries already posted stay in the ledger.')) return;
    deleteBill(bill.id);
    toast('Bill deleted.');
    ctx.refresh();
  });
};

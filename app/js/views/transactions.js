// views/transactions.js — every entry the household has recorded, the form that
// adds and edits one, the filters that find one, and the categories they hang on.

import {
  getState, getMonth, txInMonth, categoryOf, categoriesOf, addTransaction,
  updateTransaction, deleteTransaction, addCategory, renameCategory, deleteCategory,
  money, today, monthLabel
} from '../store.js';
import { esc, dayLabel, toast, on } from '../ui.js';

export const title = 'Transactions';

const filters = { q: '', type: 'all', category: 'all' };
let editingId = null;

const form = (state, editing) => {
  const tx = editing ? state.transactions.find((t) => t.id === editing) : null;
  const cat = tx ? categoryOf(tx.categoryId) : null;
  const cats = state.categories.slice().sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  return `
  <form class="card" id="tx-form" data-testid="tx-form" novalidate>
    <div class="card-head">
      <h2>${tx ? 'Edit this entry' : 'Record an entry'}</h2>
      <p>${tx ? 'Changes are saved the moment you press Save.' : 'Income or an expense, in the month you pick.'}</p>
    </div>
    <div class="form-grid">
      <label class="field"><span>Amount</span>
        <input type="number" name="amount" data-testid="input-amount" step="0.01" min="0" placeholder="42.00" value="${tx ? esc((tx.amount / 100).toFixed(2)) : ''}" required>
      </label>
      <label class="field"><span>Date</span>
        <input type="date" name="date" data-testid="input-date" value="${esc(tx ? tx.date : (today().slice(0, 7) === getMonth() ? today() : getMonth() + '-01'))}" required>
      </label>
      <label class="field"><span>Category</span>
        <select name="categoryId" data-testid="input-category" required>
          <option value="">Pick a category…</option>
          ${cats.map((c) => `<option value="${esc(c.id)}" ${cat && cat.id === c.id ? 'selected' : ''}>${esc(c.name)} (${c.kind})</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>Note</span>
        <input type="text" name="note" data-testid="input-note" maxlength="120" placeholder="Groceries — Saturday shop" value="${esc(tx ? tx.note : '')}">
      </label>
    </div>
    <div class="actions" style="margin-top:14px">
      <button class="btn clay" type="submit" data-testid="btn-save-tx">${tx ? 'Save changes' : 'Add to the ledger'}</button>
      ${tx ? '<button class="btn secondary" type="button" data-testid="btn-cancel-edit" id="cancel-edit">Cancel</button>' : ''}
    </div>
    <p class="small muted" style="margin:10px 0 0">Amounts are what left or reached the account, in dollars and cents.</p>
  </form>`;
};

const categoryPanel = (state) => `
  <section class="card">
    <div class="card-head">
      <h2>Categories</h2>
      <p>Where each entry is filed. Names are yours.</p>
    </div>
    <form class="form-grid" id="cat-form" data-testid="category-form" novalidate>
      <label class="field" style="grid-column:span 2"><span>New category</span>
        <input type="text" name="category-name" data-testid="input-category-name" maxlength="40" placeholder="Garden & repairs">
      </label>
      <label class="field"><span>Kind</span>
        <select name="category-kind"><option value="expense">Expense</option><option value="income">Income</option></select>
      </label>
      <button class="btn secondary" type="submit" data-testid="btn-add-category">Add category</button>
    </form>
    <div class="rows" style="margin-top:14px">
      ${state.categories.map((c) => `
        <div class="row" data-testid="category-row" data-id="${esc(c.id)}" style="grid-template-columns:1fr auto auto auto;gap:8px">
          <div class="name"><span data-testid="category-name">${esc(c.name)}</span><small>${c.kind}</small></div>
          <div class="muted small">${state.transactions.filter((t) => t.categoryId === c.id).length} entries</div>
          <button class="btn secondary small" type="button" data-testid="btn-rename-category" data-id="${esc(c.id)}">Rename</button>
          <button class="btn danger small" type="button" data-testid="btn-delete-category" data-id="${esc(c.id)}">Delete</button>
        </div>`).join('')}
    </div>
  </section>`;

const matches = (t) => {
  if (filters.type !== 'all' && t.type !== filters.type) return false;
  if (filters.category !== 'all' && t.categoryId !== filters.category) return false;
  if (filters.q) {
    const cat = categoryOf(t.categoryId);
    const hay = (t.note + ' ' + (cat ? cat.name : '') + ' ' + t.date + ' ' + (t.amount / 100)).toLowerCase();
    if (!hay.includes(filters.q.toLowerCase())) return false;
  }
  return true;
};

export const render = (root, ctx) => {
  const state = getState();
  const month = getMonth();
  const rows = txInMonth(month).filter(matches)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const sum = rows.reduce((s, t) => s + (t.type === 'expense' ? -t.amount : t.amount), 0);

  root.innerHTML = `
    <header class="page-head">
      <div>
        <span class="eyebrow">${esc(monthLabel(month))}</span>
        <h1>Transactions</h1>
        <p class="lede">Every dollar and cent the household moved this month. Edit an entry in place, delete one that was never real, or search the whole month for it.</p>
      </div>
      <div class="actions"><a class="btn secondary" href="#/overview">Back to the month</a></div>
    </header>

    ${form(state, editingId)}

    <section class="card">
      <div class="card-head">
        <h2>Find an entry</h2>
        <p>${rows.length} shown · net ${esc(money(sum))}</p>
      </div>
      <div class="form-grid">
        <label class="field" style="grid-column:span 2"><span>Search</span>
          <input type="text" id="filter-q" data-testid="filter-q" placeholder="Shop, rent, 96.20…" value="${esc(filters.q)}">
        </label>
        <label class="field"><span>Kind</span>
          <select id="filter-type" data-testid="filter-type">
            <option value="all" ${filters.type === 'all' ? 'selected' : ''}>Everything</option>
            <option value="expense" ${filters.type === 'expense' ? 'selected' : ''}>Expenses</option>
            <option value="income" ${filters.type === 'income' ? 'selected' : ''}>Income</option>
          </select>
        </label>
        <label class="field"><span>Category</span>
          <select id="filter-category" data-testid="filter-category">
            <option value="all">All categories</option>
            ${state.categories.map((c) => `<option value="${esc(c.id)}" ${filters.category === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </label>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>This month's ledger</h2>
        <p>${esc(monthLabel(month))}</p>
      </div>
      ${rows.length ? `<div class="table-wrap"><table data-testid="tx-table">
        <thead><tr><th>Date</th><th>Note</th><th>Category</th><th>Kind</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody>${rows.map((t) => {
          const cat = categoryOf(t.categoryId) || { name: 'Uncategorised', color: '#999' };
          return `<tr data-testid="tx-row" data-id="${esc(t.id)}">
            <td class="muted">${esc(dayLabel(t.date))}</td>
            <td>${esc(t.note || '—')}</td>
            <td><span class="chip"><span class="swatch" style="background:${esc(cat.color)}"></span>${esc(cat.name)}</span></td>
            <td class="muted">${t.type === 'income' ? 'Income' : 'Expense'}${t.recurring ? ' · bill' : ''}</td>
            <td class="num ${t.type === 'income' ? 'income' : 'expense'}">${t.type === 'income' ? '+' : '−'}${esc(money(t.amount))}</td>
            <td style="white-space:nowrap">
              <button class="btn secondary small" data-testid="btn-edit-tx" data-id="${esc(t.id)}" type="button">Edit</button>
              <button class="btn danger small" data-testid="btn-delete-tx" data-id="${esc(t.id)}" type="button">Delete</button>
            </td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>` : '<p class="empty">Nothing matches that yet. Clear the search, or <a href="#/transactions?new=expense">record a new entry</a>.</p>'}
    </section>

    ${categoryPanel(state)}
  `;

  // add / edit
  const txForm = root.querySelector('#tx-form');
  txForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(txForm);
    const input = {
      amount: Math.round(Number(data.get('amount')) * 100),
      date: String(data.get('date') || ''),
      categoryId: String(data.get('categoryId') || ''),
      note: String(data.get('note') || '')
    };
    try {
      if (editingId) { updateTransaction(editingId, input); toast('Entry updated.'); editingId = null; }
      else { addTransaction(input); toast('Added to the ledger.'); }
      ctx.refresh();
    } catch (err) { toast(err.message); }
  });

  const cancel = root.querySelector('#cancel-edit');
  if (cancel) cancel.addEventListener('click', () => { editingId = null; ctx.refresh(); });

  on(root, '[data-testid="btn-edit-tx"]', 'click', (e, el) => {
    editingId = el.dataset.id;
    ctx.refresh();
    const first = root.querySelector('[data-testid="input-amount"]');
    if (first) { first.focus(); first.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  });

  on(root, '[data-testid="btn-delete-tx"]', 'click', (e, el) => {
    const t = getState().transactions.find((x) => x.id === el.dataset.id);
    if (!t) return;
    const ok = window.confirm('Delete "' + (t.note || 'this entry') + '" of ' + money(t.amount) + '? This cannot be undone.');
    if (!ok) return;
    deleteTransaction(t.id);
    toast('Entry deleted.');
    ctx.refresh();
  });

  const q = root.querySelector('#filter-q');
  q.addEventListener('input', () => { filters.q = q.value; ctx.rerenderList(); });
  const ft = root.querySelector('#filter-type');
  ft.addEventListener('change', () => { filters.type = ft.value; ctx.rerenderList(); });
  const fc = root.querySelector('#filter-category');
  fc.addEventListener('change', () => { filters.category = fc.value; ctx.rerenderList(); });

  const catForm = root.querySelector('#cat-form');
  catForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(catForm);
    try {
      addCategory({ name: data.get('category-name'), kind: data.get('category-kind') });
      toast('Category added.');
      ctx.refresh();
    } catch (err) { toast(err.message); }
  });

  on(root, '[data-testid="btn-rename-category"]', 'click', (e, el) => {
    const cat = categoryOf(el.dataset.id);
    if (!cat) return;
    const name = window.prompt('Rename "' + cat.name + '" to:', cat.name);
    if (name == null) return;
    try { renameCategory(cat.id, name); toast('Category renamed.'); ctx.refresh(); } catch (err) { toast(err.message); }
  });

  on(root, '[data-testid="btn-delete-category"]', 'click', (e, el) => {
    const cat = categoryOf(el.dataset.id);
    if (!cat) return;
    try {
      deleteCategory(cat.id);
      toast('Category deleted.');
      ctx.refresh();
    } catch (err) { toast(err.message); }
  });
};

export const focusNew = () => {
  const el = document.querySelector('[data-testid="input-amount"]');
  if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
};

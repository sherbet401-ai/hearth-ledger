// views/data.js — the whole ledger in and out: an export you can keep, an
// import that puts it back, the sample month, and the button that empties it.
// Nothing here sends a byte anywhere: the file is made in this tab.

import {
  getState, getMonth, exportJSON, parseImport, replaceState, clearAll, loadSample,
  money, totals, monthLabel
} from '../store.js';
import { buildSample } from '../sample.js';
import { esc, toast } from '../ui.js';

export const title = 'Your data';

const storageLine = () => {
  try {
    const raw = localStorage.getItem('hearth-ledger/v1') || '';
    const bytes = new Blob([raw]).size;
    return bytes ? (bytes / 1024).toFixed(1) + ' kB on this device' : 'nothing saved yet';
  } catch {
    return 'storage unavailable in this browser';
  }
};

export const render = (root, ctx) => {
  const state = getState();
  const month = getMonth();
  const t = totals(month);
  const counts = {
    transactions: state.transactions.length,
    categories: state.categories.length,
    budgets: Object.values(state.budgets).reduce((s, m) => s + Object.keys(m).length, 0),
    goals: state.goals.length,
    bills: state.bills.length
  };

  root.innerHTML = `
    <header class="page-head">
      <div>
        <span class="eyebrow">This device</span>
        <h1>Your data</h1>
        <p class="lede">Hearth Ledger keeps the whole household in this browser's own storage. No account, no sync, no server: take a copy with you, put one back, or start the month clean.</p>
      </div>
    </header>

    <section class="card">
      <div class="card-head">
        <h2>What is here</h2>
        <p>${esc(storageLine())}</p>
      </div>
      <div class="table-wrap">
        <table>
          <tbody>
            <tr><th>Transactions</th><td class="num">${counts.transactions}</td><td class="muted">income and spending entries</td></tr>
            <tr><th>Categories</th><td class="num">${counts.categories}</td><td class="muted">your filing system</td></tr>
            <tr><th>Budget limits</th><td class="num">${counts.budgets}</td><td class="muted">across every month saved</td></tr>
            <tr><th>Savings goals</th><td class="num">${counts.goals}</td><td class="muted">${esc(money(state.goals.reduce((s, g) => s + g.saved, 0)))} set aside</td></tr>
            <tr><th>Recurring bills</th><td class="num">${counts.bills}</td><td class="muted">monthly templates</td></tr>
            <tr><th>${esc(monthLabel(month))}</th><td class="num">${esc(money(t.balance))}</td><td class="muted">${esc(money(t.income))} in, ${esc(money(t.spending))} out</td></tr>
          </tbody>
        </table>
      </div>
      ${state.sample ? '<p class="callout" style="margin-top:14px"><span class="sample-tag">Sample household</span> These figures are invented. Clear them below when you are ready for your own.</p>' : ''}
    </section>

    <div class="cols-2 grid">
      <section class="card">
        <div class="card-head">
          <h2>Take a copy</h2>
        </div>
        <p class="small">A single JSON file with every entry, category, limit, goal and bill. Keep it wherever you keep the important things.</p>
        <div class="actions" style="margin-top:12px">
          <button class="btn" type="button" id="export-btn" data-testid="btn-export">Download the export</button>
          <button class="btn secondary" type="button" id="copy-btn" data-testid="btn-copy-export">Copy to clipboard</button>
        </div>
        <p class="small muted" style="margin-top:10px">The export holds personal figures: what you earn, where you live, what you owe.</p>
      </section>

      <section class="card">
        <div class="card-head">
          <h2>Put a copy back</h2>
        </div>
        <form id="import-form">
          <label class="field"><span>Choose the export file</span>
            <input type="file" accept="application/json,.json" id="import-file" data-testid="input-import">
          </label>
          <label class="field" style="margin-top:10px"><span>…or paste it here</span>
            <textarea id="import-text" data-testid="input-import-text" placeholder='{"format":"hearth-ledger/v1", …}'></textarea>
          </label>
          <div class="actions" style="margin-top:10px">
            <button class="btn clay" type="submit" data-testid="btn-import">Replace this ledger</button>
          </div>
        </form>
        <p class="small muted" style="margin-top:8px">Importing replaces what is in this browser now, so export first if you want to keep both.</p>
      </section>
    </div>

    <section class="card">
      <div class="card-head">
        <h2>Start again</h2>
      </div>
      <div class="actions">
        <button class="btn secondary" type="button" id="sample-btn" data-testid="btn-load-sample">Load the sample household</button>
        <button class="btn danger" type="button" id="clear-btn" data-testid="btn-clear">Clear everything and start empty</button>
      </div>
      <p class="small muted" style="margin-top:10px">Clearing deletes every entry, limit, goal and bill in this browser. There is no undo: export first.</p>
    </section>
  `;

  const exportBtn = root.querySelector('#export-btn');
  exportBtn.addEventListener('click', () => {
    const text = exportJSON();
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hearth-ledger-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Export downloaded.');
  });

  const copyBtn = root.querySelector('#copy-btn');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(exportJSON());
      toast('Export copied.');
    } catch {
      toast('This browser would not let the page reach the clipboard.');
    }
  });

  const importForm = root.querySelector('#import-form');
  const fileInput = root.querySelector('#import-file');
  const textArea = root.querySelector('#import-text');

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    textArea.value = await file.text();
    toast('File read: press Replace to load it.');
  });

  importForm.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      const next = parseImport(textArea.value);
      const count = next.transactions.length;
      if (!window.confirm('Replace this ledger with an import of ' + count + ' entries? Everything in this browser now is lost.')) return;
      replaceState(next, { sample: false });
      textArea.value = '';
      toast('Import loaded.');
      ctx.refresh();
    } catch (err) {
      toast(err.message || 'That file could not be read.');
    }
  });

  root.querySelector('#sample-btn').addEventListener('click', () => {
    if (!window.confirm('Load the sample household? It replaces what is here now.')) return;
    loadSample(buildSample);
    toast('Sample household loaded.');
    ctx.refresh();
  });

  root.querySelector('#clear-btn').addEventListener('click', () => {
    if (!window.confirm('Clear every entry, limit, goal and bill in this browser? There is no undo.')) return;
    clearAll();
    toast('Ledger cleared. A blank month is ready.');
    ctx.refresh();
  });
};

// views/goals.js — the things the household is saving towards, and the money
// already set aside for them. A goal is a pot, not an account: nothing here
// moves money anywhere, it records what has been put by.

import { getState, addGoal, contribute, deleteGoal, money, toCents } from '../store.js';
import { meter } from '../charts.js';
import { esc, toast, on } from '../ui.js';

export const title = 'Goals';

export const render = (root, ctx) => {
  const state = getState();
  const totalSaved = state.goals.reduce((s, g) => s + g.saved, 0);
  const totalTarget = state.goals.reduce((s, g) => s + g.target, 0);
  const done = state.goals.filter((g) => g.saved >= g.target).length;

  root.innerHTML = `
    <header class="page-head">
      <div>
        <span class="eyebrow">Set aside</span>
        <h1>Savings goals</h1>
        <p class="lede">A buffer for the boiler, a bike for a birthday, a week away in August. Put a little by each month and the pot fills in front of you.</p>
      </div>
    </header>

    <section class="stats" aria-label="Goal totals">
      <article class="stat saved"><span class="label">Set aside</span><span class="figure">${esc(money(totalSaved))}</span><span class="hint">across ${state.goals.length} goals</span></article>
      <article class="stat balance"><span class="label">Targets</span><span class="figure">${esc(money(totalTarget))}</span><span class="hint">the whole plan</span></article>
      <article class="stat income"><span class="label">Complete</span><span class="figure">${done}</span><span class="hint">goals at their target</span></article>
      <article class="stat spend"><span class="label">Still to find</span><span class="figure">${esc(money(Math.max(0, totalTarget - totalSaved)))}</span><span class="hint">${totalTarget ? Math.min(100, Math.round((totalSaved / totalTarget) * 100)) : 0}% of the plan saved</span></article>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>A new goal</h2>
        <p>Name it after the thing, not the number.</p>
      </div>
      <form class="form-grid" id="goal-form" novalidate>
        <label class="field" style="grid-column:span 2"><span>What are you saving for?</span>
          <input type="text" name="goal-name" data-testid="input-goal-name" maxlength="60" placeholder="New boiler">
        </label>
        <label class="field"><span>Target</span>
          <input type="number" name="goal-target" data-testid="input-goal-target" min="1" step="1" placeholder="2400">
        </label>
        <button class="btn clay" type="submit" data-testid="btn-add-goal">Add goal</button>
      </form>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>What you are saving for</h2>
        <p>${state.goals.length ? math(state) : 'Nothing yet'}</p>
      </div>
      ${state.goals.length ? `<div class="rows">${state.goals.map((g) => {
        const share = Math.min(100, Math.round((g.saved / g.target) * 100));
        return `<div class="row goal" data-testid="goal-row" data-id="${esc(g.id)}">
          <div class="name"><span data-testid="goal-name">${esc(g.name)}</span><small>${share}% of ${esc(money(g.target))}</small></div>
          <div>
            ${meter(g.saved, g.target, { testid: 'goal-progress', label: g.name + ' saved' })}
            <span class="small ${share >= 100 ? 'pos' : 'muted'}">${esc(money(g.saved))} saved${share >= 100 ? ' · at the target' : ' · ' + esc(money(g.target - g.saved)) + ' to go'}</span>
          </div>
          <form data-contribute="${esc(g.id)}" style="display:flex;gap:6px" novalidate>
            <label class="field"><span class="muted small">Put by</span>
              <input type="number" name="contribute-amount" data-testid="input-contribute" min="1" step="1" placeholder="50">
            </label>
            <button class="btn secondary small" type="submit" data-testid="btn-contribute" style="align-self:end">Add</button>
          </form>
          <button class="btn danger small" type="button" data-testid="btn-delete-goal" data-id="${esc(g.id)}">Delete</button>
        </div>`;
      }).join('')}</div>` : '<p class="empty">No goals yet. A first one is usually the emergency buffer: three months of bills.</p>'}
    </section>
  `;

  const goalForm = root.querySelector('#goal-form');
  goalForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(goalForm);
    try {
      addGoal({ name: data.get('goal-name'), target: Math.round(Number(data.get('goal-target')) * 100) });
      toast('Goal added.');
      ctx.refresh();
    } catch (err) { toast(err.message); }
  });

  root.querySelectorAll('form[data-contribute]').forEach((f) => {
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = new FormData(f).get('contribute-amount');
      try {
        contribute(f.dataset.contribute, toCents(amount || 0));
        toast('Put by.');
        ctx.refresh();
      } catch (err) { toast(err.message); }
    });
  });

  on(root, '[data-testid="btn-delete-goal"]', 'click', (e, el) => {
    const goal = getState().goals.find((g) => g.id === el.dataset.id);
    if (!goal) return;
    if (!window.confirm('Delete the goal "' + goal.name + '"? The ' + money(goal.saved) + ' set aside stops being counted.')) return;
    deleteGoal(goal.id);
    toast('Goal deleted.');
    ctx.refresh();
  });
};

const math = (state) => {
  const saved = state.goals.reduce((s, g) => s + g.saved, 0);
  const target = state.goals.reduce((s, g) => s + g.target, 0);
  return money(saved) + ' of ' + money(target) + ' (' + (target ? Math.round((saved / target) * 100) : 0) + '%)';
};

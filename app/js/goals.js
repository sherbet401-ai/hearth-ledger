/*!
 * app/js/goals.js — savings goals for Ruled
 *
 * A goal is a pot with a target, an optional date to reach it, and every
 * contribution recorded one at a time so progress is something you can look
 * back over. Storage is AHB.core (see sample-data.js); state.goals is
 *   { id, name, target, saved, targetDate, note,
 *     contributions: [{ id, date, amount, note }], createdAt }
 * with amounts in major units (2 decimals), the same as the rest of the ledger.
 *
 * Rendered into the shell's goal-list mount using the app's own classes, so
 * this screen is the same paper, type and colour as the rest of Ruled.
 * Load order: sample-data.js first (AHB.core), then this file, then app.js.
 *
 * Test hooks: [data-testid=goal-row][data-id], [data-testid=goal-form],
 *   [data-testid=btn-add-goal], [data-testid=btn-contribute],
 *   [data-testid=btn-edit-goal], [data-testid=btn-save-goal],
 *   [data-testid=btn-delete-goal], [data-testid=goal-contributions].
 */
(function (global) {
  'use strict';

  var A = global.AHB || (global.AHB = {});
  var MAX_GOALS = 24;

  function core() {
    if (!A.core) throw new Error('goals.js needs sample-data.js loaded first (AHB.core)');
    return A.core;
  }

  /* ------------------------------------------------------------------ data */

  function data() {
    var st = core().readState();
    return Array.isArray(st.goals) ? st.goals : [];
  }

  function save(goals) {
    core().patch(function (st) { st.goals = goals; });
    return goals;
  }

  function find(id) {
    var list = data();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function parseAmount(raw) {
    var s = String(raw == null ? '' : raw).replace(/[\s,$]/g, '');
    if (s === '') return NaN;
    var n = Number(s);
    return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }

  function normalise(input) {
    var c = core();
    var name = String((input && input.name) || '').trim();
    var target = parseAmount(input && input.target);
    var targetDate = String((input && input.targetDate) || '').trim();
    var note = String((input && input.note) || '').trim();
    if (!name) return { error: 'Give the goal a name.' };
    if (name.length > 60) return { error: 'Keep the name under 60 characters.' };
    if (!isFinite(target) || target <= 0) return { error: 'Enter a target amount above zero.' };
    if (target > 100000000) return { error: 'That target is larger than this app handles.' };
    if (targetDate && !c.isISO(targetDate)) return { error: 'Use a real date for the target.' };
    return {
      value: {
        name: name,
        target: c.money(target),
        targetDate: targetDate || '',
        note: note.slice(0, 160)
      }
    };
  }

  function add(input) {
    var c = core();
    var n = normalise(input);
    if (n.error) return { error: n.error };
    var list = data();
    if (list.length >= MAX_GOALS) return { error: 'That is a lot of goals. Remove one first.' };
    var goal = {
      id: c.uid('goal'),
      name: n.value.name,
      target: n.value.target,
      saved: 0,
      targetDate: n.value.targetDate,
      note: n.value.note,
      contributions: [],
      createdAt: new Date().toISOString()
    };
    list.push(goal);
    save(list);
    return { goal: goal };
  }

  function update(id, patchIn) {
    var list = data();
    var goal = null, i;
    for (i = 0; i < list.length; i++) if (list[i].id === id) { goal = list[i]; break; }
    if (!goal) return { error: 'That goal is no longer here.' };
    var n = normalise({
      name: patchIn && patchIn.name != null ? patchIn.name : goal.name,
      target: patchIn && patchIn.target != null ? patchIn.target : goal.target,
      targetDate: patchIn && patchIn.targetDate != null ? patchIn.targetDate : goal.targetDate,
      note: patchIn && patchIn.note != null ? patchIn.note : goal.note
    });
    if (n.error) return { error: n.error };
    goal.name = n.value.name;
    goal.target = n.value.target;
    goal.targetDate = n.value.targetDate;
    goal.note = n.value.note;
    save(list);
    return { goal: goal };
  }

  function remove(id) {
    var list = data();
    var kept = [], removed = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) removed = list[i];
      else kept.push(list[i]);
    }
    if (!removed) return { error: 'That goal is no longer here.' };
    save(kept);
    return { goal: removed };
  }

  function restore(goal) {
    if (!goal || !goal.id) return { error: 'Nothing to undo.' };
    var list = data();
    for (var i = 0; i < list.length; i++) if (list[i].id === goal.id) return { goal: list[i] };
    list.push(goal);
    save(list);
    return { goal: goal };
  }

  function contribute(id, amountRaw, opts) {
    var c = core();
    var list = data();
    var goal = null, i;
    for (i = 0; i < list.length; i++) if (list[i].id === id) { goal = list[i]; break; }
    if (!goal) return { error: 'That goal is no longer here.' };
    var amount = parseAmount(amountRaw);
    if (!isFinite(amount) || amount <= 0) return { error: 'Enter an amount above zero.' };
    var date = (opts && opts.date) || c.today();
    if (!c.isISO(date)) return { error: 'Use a real date.' };
    goal.contributions = Array.isArray(goal.contributions) ? goal.contributions : [];
    goal.contributions.push({
      id: c.uid('contrib'),
      date: date,
      amount: c.money(amount),
      note: String((opts && opts.note) || '').slice(0, 120)
    });
    goal.saved = c.money(goal.contributions.reduce(function (s, k) { return s + (Number(k.amount) || 0); }, 0));
    save(list);
    return { goal: goal, contribution: goal.contributions[goal.contributions.length - 1] };
  }

  function progress(goal) {
    var c = core();
    var target = Number(goal && goal.target) || 0;
    var saved = Number(goal && goal.saved) || 0;
    var remaining = Math.max(0, c.money(target - saved));
    var pct = target > 0 ? Math.min(100, Math.round((saved / target) * 1000) / 10) : 0;
    var daysLeft = 0;
    var monthlyNeeded = 0;
    if (goal && goal.targetDate) {
      daysLeft = c.daysBetween(c.today(), goal.targetDate);
      if (remaining > 0 && daysLeft > 0) monthlyNeeded = c.money(remaining / (daysLeft / 30.44));
    }
    return {
      pct: pct,
      remaining: remaining,
      saved: saved,
      target: target,
      complete: target > 0 && saved >= target,
      daysLeft: daysLeft,
      monthlyNeeded: monthlyNeeded
    };
  }

  function totalSaved() {
    return core().money(data().reduce(function (s, g) { return s + (Number(g.saved) || 0); }, 0));
  }

  /* -------------------------------------------------------------------- UI */

  var CSS = [
    '.ahb-goals{display:grid;gap:var(--space-4)}',
    '.ahb-goals .add-grid{display:grid;gap:var(--space-3);grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));align-items:end}',
    '.ahb-goals .add-grid .btn{justify-self:start;align-self:end}',
    '.ahb-goals .goal-actions{display:flex;flex-wrap:wrap;gap:.4rem;align-items:center;border-top:1px dashed var(--rule);padding-top:.7rem;margin-top:.15rem}',
    '.ahb-goals .goal-actions .field{max-width:8.5rem}',
    '.ahb-goals .goal-actions .input{min-height:2.1rem}',
    '.ahb-goals .push{flex:1 1 auto}',
    '.ahb-goals .history{list-style:none;margin:.2rem 0 0;padding:0;display:grid;gap:.1rem;font-size:var(--step--1);color:var(--ink-2)}',
    '.ahb-goals .history li{display:flex;justify-content:space-between;gap:1rem;border-bottom:1px dotted var(--rule);padding:.22rem 0}',
    '.ahb-goals .history li:last-child{border-bottom:0}',
    '.ahb-goals .goal-note{margin:0;font-size:var(--step--1);color:var(--ink-2);line-height:1.45}',
    '@media (max-width:560px){.ahb-goals .add-grid{grid-template-columns:minmax(0,1fr)}.ahb-goals .add-grid .btn{width:100%}.ahb-goals .goal-actions .field{max-width:none;flex:1 1 100%}.ahb-goals .goal-actions .btn{flex:1 1 auto}}'
  ].join('');

  function el(tag, attrs, kids) { return core().h(tag, attrs, kids); }

  function prettyDate(iso) {
    var c = core();
    var d = c.parseISO(iso);
    if (!d) return String(iso || '');
    try { return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
    catch (e) { return iso; }
  }

  function stat(label, value, meta, extra) {
    return el('div', { class: 'stat' + (extra ? ' ' + extra : '') }, [
      el('span', { class: 'stat-label', text: label }),
      el('span', { class: 'stat-value num', text: value }),
      el('span', { class: 'stat-meta', text: meta })
    ]);
  }

  function mount(root) {
    var c = core();
    if (!root || typeof global.document === 'undefined') return null;
    if (root.getAttribute('data-goals-mounted')) return root.__ahbGoals || null;
    root.setAttribute('data-goals-mounted', '1');
    c.injectStyle('ahb-goals-css', CSS);
    root.classList.add('ahb-goals');

    var editing = null;
    var historyFor = null;
    var error = '';
    var status = '';
    var lastRemoved = null;
    var undoTimer = null;

    function setError(msg) { error = msg || ''; }
    function setStatus(msg, undo) {
      status = msg || '';
      lastRemoved = undo || null;
      if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
      if (undo) undoTimer = setTimeout(function () { lastRemoved = null; status = ''; undoTimer = null; render(); }, 20000);
    }

    function field(labelText, input) {
      return el('label', { class: 'field' }, [el('span', { class: 'field-label', text: labelText }), input]);
    }

    function summary(goals) {
      var totals = goals.reduce(function (acc, g) {
        var p = progress(g);
        acc.target += p.target;
        acc.saved += p.saved;
        if (p.complete) acc.done++;
        return acc;
      }, { target: 0, saved: 0, done: 0 });
      var share = totals.target > 0 ? Math.round((totals.saved / totals.target) * 100) : 0;
      return el('div', { class: 'stats' }, [
        stat('Put aside', c.fmt(totals.saved), 'across ' + goals.length + (goals.length === 1 ? ' goal' : ' goals')),
        stat('Targets', c.fmt(totals.target), 'the whole plan'),
        stat('Reached', String(totals.done), totals.done === 1 ? 'goal at its target' : 'goals at their target'),
        stat('Still to find', c.fmt(Math.max(0, totals.target - totals.saved)), share + '% of the plan saved', 'stat--key')
      ]);
    }

    function addForm() {
      var name = el('input', { class: 'input', type: 'text', name: 'goal-name', placeholder: 'New boiler', autocomplete: 'off', maxlength: '60' });
      var target = el('input', { class: 'input', type: 'text', name: 'goal-target', inputmode: 'decimal', placeholder: '2400' });
      var date = el('input', { class: 'input', type: 'date', name: 'goal-date' });
      var submit = el('button', { class: 'btn btn-primary', type: 'submit', 'data-testid': 'btn-add-goal', text: 'Add goal' });
      var form = el('form', { 'data-testid': 'goal-form', novalidate: 'novalidate' }, [
        el('div', { class: 'add-grid' }, [
          field('What is it for?', name),
          field('Target amount', target),
          field('Reach it by (optional)', date),
          submit
        ])
      ]);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var res = add({ name: name.value, target: target.value, targetDate: date.value });
        if (res.error) { setError(res.error); render(); return; }
        setError('');
        setStatus('Added “' + res.goal.name + '”.');
        render();
        var again = root.querySelector('input[name="goal-name"]');
        if (again) again.focus();
      });
      return el('section', { class: 'card' }, [
        el('h2', { class: 'card-title', text: 'Add a goal' }),
        el('p', { class: 'card-note', text: 'Name it after the thing, not the number. Contributions are recorded in this browser with the rest of the ledger.' }),
        form
      ]);
    }

    function editForm(goal) {
      var name = el('input', { class: 'input', type: 'text', name: 'goal-edit-name', value: goal.name, maxlength: '60' });
      var target = el('input', { class: 'input', type: 'text', name: 'goal-edit-target', inputmode: 'decimal', value: String(goal.target), 'data-testid': 'input-goal-edit-target' });
      var date = el('input', { class: 'input', type: 'date', name: 'goal-edit-date', value: goal.targetDate || '' });
      var saveBtn = el('button', { class: 'btn btn-primary btn-sm', type: 'submit', 'data-testid': 'btn-save-goal', text: 'Save' });
      var cancel = el('button', { class: 'btn btn-quiet btn-sm', type: 'button', text: 'Cancel', onclick: function () { editing = null; setError(''); render(); } });
      var form = el('form', { 'data-testid': 'goal-edit-form', novalidate: 'novalidate' }, [
        el('div', { class: 'add-grid' }, [
          field('Goal name', name),
          field('Target amount', target),
          field('Reach it by', date),
          el('div', { class: 'cluster' }, [saveBtn, cancel])
        ])
      ]);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var res = update(goal.id, { name: name.value, target: target.value, targetDate: date.value });
        if (res.error) { setError(res.error); render(); return; }
        editing = null; setError('');
        setStatus('Saved changes to “' + res.goal.name + '”.');
        render();
      });
      return form;
    }

    function goalRow(goal) {
      var p = progress(goal);
      var row = el('div', { class: 'goal', 'data-testid': 'goal-row', 'data-id': goal.id });

      row.appendChild(el('div', { class: 'goal-top' }, [
        el('span', { class: 'goal-name', text: goal.name }),
        el('span', { class: 'badge ' + (p.complete ? 'badge--good' : 'badge--quiet'), text: p.complete ? 'Reached' : p.pct + '%' })
      ]));
      if (goal.note) row.appendChild(el('p', { class: 'goal-note', text: goal.note }));

      var bar = el('div', { class: 'progress' }, [
        el('span', { class: 'progress-fill', 'data-state': p.complete ? 'ok' : 'ok' })
      ]);
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', goal.name + ' progress');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', String(Math.round(p.target * 100)));
      bar.setAttribute('aria-valuenow', String(Math.round(p.saved * 100)));
      bar.setAttribute('aria-valuetext', c.fmt(p.saved) + ' of ' + c.fmt(p.target));
      bar.firstChild.style.width = Math.max(1, Math.min(100, p.pct)) + '%';
      row.appendChild(bar);

      var figures = c.fmt(p.saved) + ' of ' + c.fmt(p.target);
      if (goal.targetDate) figures += ' · by ' + prettyDate(goal.targetDate);
      if (p.complete) figures += ' · at the target';
      else figures += ' · ' + c.fmt(p.remaining) + ' to go';
      if (p.monthlyNeeded > 0) figures += ' · ' + c.fmt(p.monthlyNeeded) + ' a month to get there';
      row.appendChild(el('span', { class: 'goal-figures num', text: figures }));

      if (editing === goal.id) {
        row.appendChild(editForm(goal));
        return row;
      }

      var amount = el('input', {
        class: 'input', type: 'text', name: 'contribute-amount', inputmode: 'decimal', placeholder: '150',
        'aria-label': 'Amount to put by for ' + goal.name, 'data-testid': 'input-contribute-amount'
      });
      var addBtn = el('button', {
        class: 'btn btn-ghost btn-sm', type: 'button', 'data-testid': 'btn-contribute', text: 'Put it by',
        onclick: function () {
          var res = contribute(goal.id, amount.value);
          if (res.error) { setError(res.error); render(); return; }
          setError('');
          setStatus('Put ' + c.fmt(res.contribution.amount) + ' by for “' + goal.name + '”.');
          render();
        }
      });
      var histBtn = el('button', {
        class: 'btn btn-quiet btn-sm', type: 'button', 'data-testid': 'goal-contributions',
        text: historyFor === goal.id ? 'Hide contributions' : 'Contributions (' + (goal.contributions ? goal.contributions.length : 0) + ')',
        onclick: function () { historyFor = historyFor === goal.id ? null : goal.id; render(); }
      });
      var editBtn = el('button', {
        class: 'btn btn-quiet btn-sm', type: 'button', 'data-testid': 'btn-edit-goal', text: 'Edit',
        onclick: function () { editing = goal.id; setError(''); render(); }
      });
      var delBtn = el('button', {
        class: 'btn btn-quiet btn-sm', type: 'button', 'data-testid': 'btn-delete-goal', text: 'Delete',
        onclick: function () {
          var res = remove(goal.id);
          if (res.error) { setError(res.error); render(); return; }
          setError('');
          setStatus('Deleted “' + goal.name + '”.', res.goal);
          render();
        }
      });

      row.appendChild(el('div', { class: 'goal-actions' }, [
        field('Put by', amount),
        addBtn,
        el('span', { class: 'push' }),
        histBtn, editBtn, delBtn
      ]));

      if (historyFor === goal.id) {
        var list = el('ul', { class: 'history', 'data-testid': 'goal-history' });
        var contribs = (goal.contributions || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
        if (!contribs.length) list.appendChild(el('li', { text: 'Nothing put by yet.' }));
        for (var i = 0; i < contribs.length; i++) {
          (function (k) {
            list.appendChild(el('li', {}, [
              el('span', { text: prettyDate(k.date) + (k.note ? ' · ' + k.note : '') }),
              el('span', { class: 'num', text: c.fmt(k.amount) })
            ]));
          })(contribs[i]);
        }
        row.appendChild(list);
      }
      return row;
    }

    function emptyBlock() {
      return el('div', { class: 'empty' }, [
        el('span', { class: 'empty-title', text: 'No goals yet' }),
        el('span', { class: 'empty-hint', text: 'A laptop, a trip, a cushion of three months of bills. Add one above and it will fill up in front of you.' })
      ]);
    }

    function render() {
      c.clearNode(root);
      var goals = data();

      root.appendChild(summary(goals));
      root.appendChild(addForm());

      if (error) root.appendChild(el('p', { class: 'form-error', role: 'alert', 'aria-live': 'polite', text: error }));

      if (!goals.length) {
        root.appendChild(emptyBlock());
      } else {
        var list = el('div', { class: 'goal-list' });
        for (var i = 0; i < goals.length; i++) list.appendChild(goalRow(goals[i]));
        root.appendChild(list);
      }

      var st = el('p', { class: 'section-note', role: 'status', 'aria-live': 'polite' }, [
        el('span', { text: status || 'Money put by here is recorded, not moved: nothing leaves your bank from this page.' })
      ]);
      if (lastRemoved) {
        st.appendChild(el('button', {
          class: 'btn btn-quiet btn-sm', type: 'button', 'data-testid': 'btn-undo-goal', text: 'Undo',
          onclick: function () {
            var back = lastRemoved;
            restore(back);
            setStatus('Restored “' + back.name + '”.');
            render();
          }
        }));
      }
      root.appendChild(st);
    }

    var api = { render: render, root: root };
    root.__ahbGoals = api;
    var off = c.subscribe(function (ev) {
      if (ev && (ev.source === 'goals' || ev.source === 'clear' || ev.source === 'sample' || ev.source === 'storage' || ev.source === 'data')) {
        if (!root.contains(global.document.activeElement) || ev.source === 'clear') render();
      }
    });
    api.destroy = function () { off(); root.removeAttribute('data-goals-mounted'); delete root.__ahbGoals; };

    render();
    return api;
  }

  function autoMount() {
    if (typeof global.document === 'undefined' || !global.document) return;
    var slots = global.document.querySelectorAll('[data-goals-root], #goals-panel, .ahb-goals-slot');
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].getAttribute('data-goals-mounted')) continue;
      mount(slots[i]);
    }
  }
  if (typeof global.document !== 'undefined' && global.document) {
    if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', autoMount);
    else autoMount();
    global.document.addEventListener('ahb:mount', autoMount);
  }

  A.Goals = {
    list: data,
    get: find,
    add: add,
    update: update,
    remove: remove,
    restore: restore,
    contribute: contribute,
    progress: progress,
    totalSaved: totalSaved,
    mount: mount,
    render: autoMount
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = A.Goals; }
})(typeof globalThis !== 'undefined' ? globalThis : this);

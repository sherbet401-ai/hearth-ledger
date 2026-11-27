/*!
 * app/js/bills.js — the bills that come round again
 *
 * A bill is a name, an amount, how often it repeats and when it is next due.
 * Marking one paid writes a real expense into the ledger on that date and moves
 * the bill on to its next occurrence, so the month stays honest without anyone
 * retyping rent. Storage is AHB.core (see sample-data.js); state.bills is
 *   { id, name, amount, cadence, categoryId, nextDue, anchorDay, lastPaidAt, createdAt }
 * with amounts in major units.
 *
 * Rendered into the shell's bill-list mount with the app's own classes.
 * Load order: sample-data.js first (AHB.core), then this file, then app.js.
 *
 * Test hooks: [data-testid=bill-row][data-id], [data-testid=bill-form],
 *   [data-testid=btn-add-bill], [data-testid=btn-post-bill],
 *   [data-testid=btn-edit-bill], [data-testid=btn-save-bill],
 *   [data-testid=btn-delete-bill], [data-testid=bills-upcoming],
 *   [data-testid=bill-days].
 */
(function (global) {
  'use strict';

  var A = global.AHB || (global.AHB = {});

  function core() {
    if (!A.core) throw new Error('bills.js needs sample-data.js loaded first (AHB.core)');
    return A.core;
  }

  var CADENCES = {
    weekly: { label: 'Every week', months: 0, days: 7, unit: 'a week' },
    monthly: { label: 'Every month', months: 1, days: 0, unit: 'a month' },
    quarterly: { label: 'Every 3 months', months: 3, days: 0, unit: 'a quarter' },
    yearly: { label: 'Every year', months: 12, days: 0, unit: 'a year' }
  };

  /* ------------------------------------------------------------------ data */

  function data() {
    var st = core().readState();
    return Array.isArray(st.bills) ? st.bills : [];
  }
  function save(bills) {
    core().patch(function (st) { st.bills = bills; });
    return bills;
  }
  function find(id) {
    var list = data();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* The ledger only accepts a transaction filed under a real expense category,
     so a bill always carries one; an older bill without one inherits the first. */
  function expenseCategories() {
    return (core().readState().categories || []).filter(function (cat) { return cat && cat.type !== 'income'; });
  }

  function firstExpenseCategoryId() {
    var list = expenseCategories();
    return list.length ? list[0].id : '';
  }
  function parseAmount(raw) {
    var s = String(raw == null ? '' : raw).replace(/[\s,$]/g, '');
    if (s === '') return NaN;
    var n = Number(s);
    return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }

  /* first occurrence of a monthly-family due day on or after `from` */
  function nextDueForDay(day, cadenceKey, from) {
    var c = core();
    var today = from || c.today();
    var d = Math.max(1, Math.min(31, Math.round(Number(day) || 1)));
    if (cadenceKey === 'weekly') {
      var start = c.parseISO(today);
      var delta = (d - start.getDay() + 7) % 7;
      return c.addDays(today, delta);
    }
    var cursor = today.slice(0, 7) + '-01';
    var candidate = cursor.slice(0, 8) + String(Math.min(d, c.daysInMonth(cursor))).padStart(2, '0');
    if (c.daysBetween(today, candidate) < 0) {
      var step = (CADENCES[cadenceKey] || CADENCES.monthly).months || 1;
      var next = c.addMonths(cursor, step);
      candidate = next.slice(0, 8) + String(Math.min(d, c.daysInMonth(next))).padStart(2, '0');
    }
    return candidate;
  }

  function addCadence(iso, cadenceKey, anchorDay) {
    var c = core();
    var cad = CADENCES[cadenceKey] || CADENCES.monthly;
    if (cad.days) return c.addDays(iso, cad.days);
    var shifted = c.addMonths(iso, cad.months);
    if (anchorDay) {
      var last = c.daysInMonth(shifted);
      shifted = shifted.slice(0, 8) + String(Math.min(anchorDay, last)).padStart(2, '0');
    }
    return shifted;
  }

  function normalise(input) {
    var c = core();
    var name = String((input && input.name) || '').trim();
    var amount = parseAmount(input && input.amount);
    var cadence = String((input && input.cadence) || 'monthly');
    if (!CADENCES[cadence]) cadence = 'monthly';
    var categoryId = String((input && input.categoryId) || '');
    var dateIn = String((input && input.nextDate) || '').trim();
    var dayIn = input && input.day != null && input.day !== '' ? Number(input.day) : NaN;

    if (!name) return { error: 'Give the bill a name.' };
    if (name.length > 60) return { error: 'Keep the name under 60 characters.' };
    if (!isFinite(amount) || amount <= 0) return { error: 'Enter an amount above zero.' };
    if (amount > 100000000) return { error: 'That amount is larger than this app handles.' };

    var nextDue;
    if (dateIn) {
      if (!c.isISO(dateIn)) return { error: 'Use a real date for the next one.' };
      nextDue = dateIn;
    } else if (cadence === 'weekly') {
      var weekday = isFinite(dayIn) ? Math.max(0, Math.min(6, Math.round(dayIn))) : c.parseISO(c.today()).getDay();
      nextDue = nextDueForDay(weekday, 'weekly');
    } else {
      if (!isFinite(dayIn) || dayIn < 1 || dayIn > 31) return { error: 'Pick a due day between 1 and 31.' };
      nextDue = nextDueForDay(dayIn, cadence);
    }
    return {
      value: {
        name: name,
        amount: c.money(amount),
        cadence: cadence,
        categoryId: categoryId,
        nextDue: nextDue,
        anchorDay: c.parseISO(nextDue) ? c.parseISO(nextDue).getDate() : 1
      }
    };
  }

  function add(input) {
    var c = core();
    var n = normalise(input);
    if (n.error) return { error: n.error };
    if (!n.value.categoryId) n.value.categoryId = firstExpenseCategoryId();
    if (!n.value.categoryId) return { error: 'Add an expense category first, so the payment has somewhere to land.' };
    var list = data();
    var bill = {
      id: c.uid('bill'),
      name: n.value.name,
      amount: n.value.amount,
      cadence: n.value.cadence,
      categoryId: n.value.categoryId,
      nextDue: n.value.nextDue,
      anchorDay: n.value.anchorDay,
      lastPaidAt: '',
      createdAt: new Date().toISOString()
    };
    list.push(bill);
    save(list);
    return { bill: bill };
  }

  function update(id, patchIn) {
    var list = data();
    var bill = null, i;
    for (i = 0; i < list.length; i++) if (list[i].id === id) { bill = list[i]; break; }
    if (!bill) return { error: 'That bill is no longer here.' };
    var n = normalise({
      name: patchIn && patchIn.name != null ? patchIn.name : bill.name,
      amount: patchIn && patchIn.amount != null ? patchIn.amount : bill.amount,
      cadence: patchIn && patchIn.cadence != null ? patchIn.cadence : bill.cadence,
      categoryId: patchIn && patchIn.categoryId != null ? patchIn.categoryId : bill.categoryId,
      nextDate: patchIn && patchIn.nextDate != null ? patchIn.nextDate : bill.nextDue
    });
    if (n.error) return { error: n.error };
    bill.name = n.value.name;
    bill.amount = n.value.amount;
    bill.cadence = n.value.cadence;
    bill.categoryId = n.value.categoryId;
    bill.nextDue = n.value.nextDue;
    bill.anchorDay = n.value.anchorDay;
    save(list);
    return { bill: bill };
  }

  function remove(id) {
    var list = data();
    var kept = [], removed = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) removed = list[i];
      else kept.push(list[i]);
    }
    if (!removed) return { error: 'That bill is no longer here.' };
    save(kept);
    return { bill: removed };
  }

  function restore(bill) {
    if (!bill || !bill.id) return { error: 'Nothing to undo.' };
    var list = data();
    for (var i = 0; i < list.length; i++) if (list[i].id === bill.id) return { bill: list[i] };
    list.push(bill);
    save(list);
    return { bill: bill };
  }

  /* Mark paid = a real expense in the ledger, then the bill moves on. */
  function markPaid(id, opts) {
    var c = core();
    var options = opts || {};
    var list = data();
    var bill = null, i;
    for (i = 0; i < list.length; i++) if (list[i].id === id) { bill = list[i]; break; }
    if (!bill) return { error: 'That bill is no longer here.' };

    var payDate = options.date || c.today();
    if (!c.isISO(payDate)) return { error: 'Use a real date for the payment.' };

    var state = c.readState();
    for (i = 0; i < state.transactions.length; i++) {
      var t = state.transactions[i];
      if (t && t.billId === bill.id && t.date === payDate) {
        return { bill: bill, transaction: t, alreadyPaid: true };
      }
    }

    var catId = bill.categoryId;
    var known = (c.readState().categories || []).some(function (cat) { return cat && cat.id === catId && cat.type !== 'income'; });
    if (!known) {
      var fallback = expenseCategories()[0];
      if (!fallback) return { error: 'Add an expense category first, so this payment has somewhere to land.' };
      catId = fallback.id;
      bill.categoryId = catId;
    }

    var posted = c.postTransaction({
      date: payDate,
      type: 'expense',
      amount: bill.amount,
      categoryId: catId,
      note: bill.name,
      source: 'bill',
      billId: bill.id
    });
    if (posted.error) return { error: 'The ledger would not take it: ' + posted.error };
    var txn = posted.transaction;

    var due = addCadence(bill.nextDue, bill.cadence, bill.anchorDay);
    var guard = 0;
    while (c.daysBetween(payDate, due) <= 0 && guard < 60) {
      due = addCadence(due, bill.cadence, bill.anchorDay);
      guard++;
    }
    bill.nextDue = due;
    bill.lastPaidAt = payDate;
    save(list);
    c.notify('bills');
    return { bill: bill, transaction: txn };
  }

  function daysRemaining(bill, from) {
    return core().daysBetween(from || core().today(), bill.nextDue);
  }

  function upcoming(days, opts) {
    var c = core();
    var windowDays = days == null ? 30 : Number(days);
    var from = (opts && opts.from) || c.today();
    var until = c.addDays(from, windowDays);
    var out = [];
    var bills = data();
    for (var i = 0; i < bills.length; i++) {
      var bill = bills[i];
      var date = bill.nextDue;
      var guard = 0;
      if (c.daysBetween(from, date) < 0) {
        out.push({ bill: bill, date: date, daysRemaining: c.daysBetween(from, date), overdue: true });
        while (c.daysBetween(from, date) < 0 && guard < 24) {
          date = addCadence(date, bill.cadence, bill.anchorDay);
          guard++;
        }
      }
      while (date <= until && guard < 180) {
        out.push({ bill: bill, date: date, daysRemaining: c.daysBetween(from, date), overdue: false });
        date = addCadence(date, bill.cadence, bill.anchorDay);
        guard++;
      }
    }
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return out;
  }

  function totalDue(days) {
    var c = core();
    var list = upcoming(days);
    var total = 0;
    for (var i = 0; i < list.length; i++) total += Number(list[i].bill.amount) || 0;
    return c.money(total);
  }

  function monthlyCommitment() {
    var c = core();
    var bills = data();
    var total = 0;
    for (var i = 0; i < bills.length; i++) {
      var b = bills[i];
      var perMonth = b.cadence === 'weekly' ? b.amount * 52 / 12
        : b.cadence === 'quarterly' ? b.amount / 3
          : b.cadence === 'yearly' ? b.amount / 12
            : b.amount;
      total += perMonth;
    }
    return c.money(total);
  }

  function dueLabel(days) {
    if (days < 0) return Math.abs(days) === 1 ? '1 day late' : Math.abs(days) + ' days late';
    if (days === 0) return 'Due today';
    if (days === 1) return 'Due tomorrow';
    return 'In ' + days + ' days';
  }

  /* -------------------------------------------------------------------- UI */

  var CSS = [
    '.ahb-bills{display:grid;gap:var(--space-4)}',
    '.ahb-bills .add-grid{display:grid;gap:var(--space-3);grid-template-columns:repeat(auto-fit,minmax(8.5rem,1fr));align-items:end}',
    '.ahb-bills .add-grid .btn{justify-self:start;align-self:end}',
    '.ahb-bills .row-tools .input{max-width:9.4rem;min-height:2rem;padding:.25rem .4rem;font-size:.875rem}',
    '.ahb-bills .row-tools{display:flex;gap:.3rem;align-items:center;flex-wrap:nowrap}',
    '.ahb-bills .row-tools .btn{white-space:nowrap;flex:none}',
    '.ahb-bills .upcoming{display:grid;gap:0}',
    '.ahb-bills .upcoming-row{display:flex;gap:.75rem;align-items:baseline;justify-content:space-between;border-bottom:1px dotted var(--rule);padding:.45rem 0;font-size:var(--step--1);color:var(--ink-2)}',
    '.ahb-bills .upcoming-row:last-of-type{border-bottom:0}',
    '.ahb-bills .upcoming-row b{color:var(--ink);font-weight:600}',
    '.ahb-bills .upcoming-foot{margin-top:.5rem;display:flex;justify-content:flex-end}',
    '@media (max-width:560px){.ahb-bills .add-grid{grid-template-columns:minmax(0,1fr)}.ahb-bills .add-grid .btn{width:100%}.ahb-bills .ledger-row{grid-template-columns:minmax(0,1fr);align-items:start}.ahb-bills .ledger-side{flex-wrap:wrap}.ahb-bills .row-tools{flex:1 1 100%;flex-wrap:wrap;justify-content:flex-start}.ahb-bills .row-tools .input{flex:1 1 100%;max-width:none}}'
  ].join('');

  function el(tag, attrs, kids) { return core().h(tag, attrs, kids); }

  function prettyDate(iso) {
    var c = core();
    var d = c.parseISO(iso);
    if (!d) return String(iso || '');
    try { return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
    catch (e) { return iso; }
  }

  function mount(root) {
    var c = core();
    if (!root || typeof global.document === 'undefined') return null;
    if (root.getAttribute('data-bills-mounted')) return root.__ahbBills || null;
    root.setAttribute('data-bills-mounted', '1');
    c.injectStyle('ahb-bills-css', CSS);
    root.classList.add('ahb-bills');

    var error = '';
    var status = '';
    var editing = null;
    var showAllUpcoming = false;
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

    function categoryOptions(selectedId) {
      var list = expenseCategories();
      var select = el('select', { class: 'input', name: 'bill-category', 'aria-label': 'Category' });
      var chosen = selectedId && list.some(function (cat) { return cat.id === selectedId; }) ? selectedId : (list.length ? list[0].id : '');
      for (var i = 0; i < list.length; i++) {
        var opt = el('option', { value: list[i].id, text: list[i].name });
        if (list[i].id === chosen) opt.selected = true;
        select.appendChild(opt);
      }
      if (!list.length) select.appendChild(el('option', { value: '', text: 'Add a category first' }));
      return select;
    }

    function cadenceSelect(selected) {
      var select = el('select', { class: 'input', name: 'bill-cadence', 'aria-label': 'How often it repeats' });
      Object.keys(CADENCES).forEach(function (key) {
        var opt = el('option', { value: key, text: CADENCES[key].label });
        if (key === (selected || 'monthly')) opt.selected = true;
        select.appendChild(opt);
      });
      return select;
    }

    function catOf(id) {
      var cats = c.readState().categories;
      for (var i = 0; i < cats.length; i++) if (cats[i] && cats[i].id === id) return cats[i];
      return null;
    }

    function statsBlock(bills, soon) {
      var month = c.today().slice(0, 7);
      var paidThisMonth = bills.filter(function (b) { return b.lastPaidAt && b.lastPaidAt.slice(0, 7) === month; }).length;
      var nearest = bills.slice().sort(function (a, b) { return a.nextDue < b.nextDue ? -1 : 1; })[0];
      function stat(label, value, meta, extra) {
        return el('div', { class: 'stat' + (extra ? ' ' + extra : '') }, [
          el('span', { class: 'stat-label', text: label }),
          el('span', { class: 'stat-value num', text: value }),
          el('span', { class: 'stat-meta', text: meta })
        ]);
      }
      return el('div', { class: 'stats' }, [
        stat('Regular bills', c.fmt(monthlyCommitment()), bills.length + (bills.length === 1 ? ' bill on a schedule' : ' bills on a schedule')),
        stat('Due in 30 days', c.fmt(totalDue(30)), soon.length + (soon.length === 1 ? ' payment' : ' payments')),
        stat('Next one', nearest ? prettyDate(nearest.nextDue) : '—', nearest ? nearest.name : 'nothing scheduled'),
        stat('Paid this month', String(paidThisMonth), paidThisMonth === 1 ? 'bill marked paid' : 'bills marked paid', 'stat--key')
      ]);
    }

    function addForm() {
      var name = el('input', { class: 'input', type: 'text', name: 'bill-name', placeholder: 'Rent', maxlength: '60', autocomplete: 'off' });
      var amount = el('input', { class: 'input', type: 'text', name: 'bill-amount', inputmode: 'decimal', placeholder: '1850', 'aria-label': 'Amount' });
      var day = el('input', { class: 'input', type: 'number', name: 'bill-day', min: '1', max: '31', step: '1', value: '1', 'aria-label': 'Due day of the month' });
      var cadence = cadenceSelect('monthly');
      var cat = categoryOptions('');
      var btn = el('button', { class: 'btn btn-primary', type: 'submit', 'data-testid': 'btn-add-bill', text: 'Add bill' });
      var form = el('form', { 'data-testid': 'bill-form', novalidate: 'novalidate' }, [
        el('div', { class: 'add-grid' }, [
          field('What is it?', name),
          field('Amount', amount),
          field('Due day (1–31)', day),
          field('Repeats', cadence),
          field('Category', cat),
          btn
        ])
      ]);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var res = add({ name: name.value, amount: amount.value, day: day.value, cadence: cadence.value, categoryId: cat.value });
        if (res.error) { setError(res.error); render(); return; }
        setError('');
        setStatus('Added “' + res.bill.name + '”, next due ' + prettyDate(res.bill.nextDue) + '.');
        render();
        var again = root.querySelector('input[name="bill-name"]');
        if (again) again.focus();
      });
      return el('section', { class: 'card' }, [
        el('h2', { class: 'card-title', text: 'Add a bill' }),
        el('p', { class: 'card-note', text: 'Nothing is charged from here. Adding a bill only sets up the reminder; marking it paid is what writes the expense.' }),
        form
      ]);
    }

    function editForm(bill) {
      var name = el('input', { class: 'input', type: 'text', name: 'bill-edit-name', value: bill.name, maxlength: '60', 'aria-label': 'Bill name' });
      var amount = el('input', { class: 'input', type: 'text', name: 'bill-edit-amount', value: String(bill.amount), inputmode: 'decimal', 'aria-label': 'Amount' });
      var cadence = cadenceSelect(bill.cadence);
      var cat = categoryOptions(bill.categoryId);
      var nextDate = el('input', { class: 'input', type: 'date', name: 'bill-edit-date', value: bill.nextDue, 'aria-label': 'Next due date' });
      var saveBtn = el('button', { class: 'btn btn-primary btn-sm', type: 'submit', 'data-testid': 'btn-save-bill', text: 'Save' });
      var cancel = el('button', { class: 'btn btn-quiet btn-sm', type: 'button', text: 'Cancel', onclick: function () { editing = null; setError(''); render(); } });
      var form = el('form', { 'data-testid': 'bill-edit-form', novalidate: 'novalidate' }, [
        el('div', { class: 'add-grid' }, [
          field('Bill name', name),
          field('Amount', amount),
          field('Repeats', cadence),
          field('Category', cat),
          field('Next due', nextDate),
          el('div', { class: 'cluster' }, [saveBtn, cancel])
        ])
      ]);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var res = update(bill.id, { name: name.value, amount: amount.value, cadence: cadence.value, categoryId: cat.value, nextDate: nextDate.value });
        if (res.error) { setError(res.error); render(); return; }
        editing = null; setError('');
        setStatus('Saved changes to “' + res.bill.name + '”.');
        render();
      });
      return form;
    }

    function billRow(bill) {
      var days = daysRemaining(bill);
      var cat = catOf(bill.categoryId);
      var row = el('div', { class: 'ledger-row', 'data-testid': 'bill-row', 'data-id': bill.id });

      var meta = el('span', { class: 'ledger-meta' });
      if (cat) {
        meta.appendChild(el('i', { class: 'swatch', style: 'background:' + cat.color }));
        meta.appendChild(el('span', { text: cat.name }));
      }
      meta.appendChild(el('span', { class: 'dot-sep', text: (CADENCES[bill.cadence] || CADENCES.monthly).label.toLowerCase() }));
      meta.appendChild(el('span', { class: 'dot-sep', text: 'due ' + prettyDate(bill.nextDue) }));

      row.appendChild(el('div', { class: 'ledger-main' }, [
        el('span', { class: 'ledger-title', text: bill.name }),
        meta
      ]));

      var side = el('div', { class: 'ledger-side' });
      side.appendChild(el('span', { class: 'ledger-amount num', text: c.fmt(bill.amount) }));
      side.appendChild(el('span', {
        class: 'badge ' + (days < 0 ? 'badge--bad' : days <= 3 ? 'badge--warn' : 'badge--quiet'),
        'data-testid': 'bill-days',
        text: dueLabel(days)
      }));

      if (editing === bill.id) {
        side.appendChild(el('button', { class: 'btn btn-quiet btn-sm', type: 'button', text: 'Cancel', onclick: function () { editing = null; setError(''); render(); } }));
        row.appendChild(side);
        var editWrap = el('div', { class: 'ledger-main', style: 'grid-column:1/-1' }, [editForm(bill)]);
        row.appendChild(editWrap);
        return row;
      }

      var payDate = el('input', { class: 'input', type: 'date', name: 'bill-pay-date', value: c.today(), 'aria-label': 'Payment date for ' + bill.name });

      var tools = el('div', { class: 'row-tools' }, [
        payDate,
        el('button', {
          class: 'btn btn-ghost btn-sm', type: 'button', 'data-testid': 'btn-post-bill', text: 'Mark paid',
          onclick: function () {
            var res = markPaid(bill.id, { date: payDate.value || c.today() });
            if (res.error) { setError(res.error); render(); return; }
            setError('');
            if (res.alreadyPaid) setStatus('“' + bill.name + '” was already paid on ' + prettyDate(payDate.value) + '.');
            else setStatus('Paid ' + c.fmt(bill.amount) + ' for “' + bill.name + '” and wrote it into the ledger. Next due ' + prettyDate(res.bill.nextDue) + '.');
            render();
          }
        }),
        el('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-testid': 'btn-edit-bill', text: 'Edit', onclick: function () { editing = bill.id; setError(''); render(); } }),
        el('button', {
          class: 'icon-btn icon-btn--danger', type: 'button', 'data-testid': 'btn-delete-bill', 'aria-label': 'Delete ' + bill.name,
          onclick: function () {
            var res = remove(bill.id);
            if (res.error) { setError(res.error); render(); return; }
            setError('');
            setStatus('Deleted “' + bill.name + '”.', res.bill);
            render();
          }
        }, [trashIcon()])
      ]);

      side.appendChild(tools);
      row.appendChild(side);
      return row;
    }

    function trashIcon() {
      var svg = global.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('width', '18');
      svg.setAttribute('height', '18');
      var path = global.document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M5 7h14M9 7V4.5h6V7M7 7l1 13h8l1-13');
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '1.8');
      path.setAttribute('stroke-linecap', 'round');
      svg.appendChild(path);
      return svg;
    }

    function emptyBlock() {
      return el('div', { class: 'empty' }, [
        el('span', { class: 'empty-title', text: 'No bills yet' }),
        el('span', { class: 'empty-hint', text: 'Rent, power, the phone, a subscription. Add the regular ones once and each month they will be waiting here with a countdown.' })
      ]);
    }

    function render() {
      c.clearNode(root);
      var bills = data().slice().sort(function (a, b) { return a.nextDue < b.nextDue ? -1 : a.nextDue > b.nextDue ? 1 : 0; });
      var soon = upcoming(showAllUpcoming ? 90 : 30);

      root.appendChild(statsBlock(bills, soon));
      root.appendChild(addForm());
      if (error) root.appendChild(el('p', { class: 'form-error', role: 'alert', 'aria-live': 'polite', text: error }));

      if (!bills.length) {
        root.appendChild(emptyBlock());
      } else {
        var card = el('section', { class: 'card card--flush' }, [el('div', { class: 'ledger' })]);
        var ledger = card.firstChild;
        for (var i = 0; i < bills.length; i++) ledger.appendChild(billRow(bills[i]));
        root.appendChild(card);
      }

      var up = el('section', { class: 'card', 'data-testid': 'bills-upcoming' }, [
        el('div', { class: 'card-head' }, [
          el('h2', { class: 'card-title', text: showAllUpcoming ? 'Coming up, next 90 days' : 'Coming up, next 30 days' }),
          el('span', { class: 'card-note', text: c.fmt(soon.reduce(function (s, it) { return s + (Number(it.bill.amount) || 0); }, 0)) + ' in that window' })
        ])
      ]);
      var list = el('div', { class: 'upcoming' });
      var shown = soon.slice(0, showAllUpcoming ? 40 : 8);
      if (!shown.length) list.appendChild(el('p', { class: 'section-note', text: 'Nothing due in this window.' }));
      for (var j = 0; j < shown.length; j++) {
        (function (item) {
          list.appendChild(el('div', { class: 'upcoming-row' }, [
            el('span', {}, [el('b', { text: item.bill.name }), ' · ' + prettyDate(item.date)]),
            el('span', { class: 'num', text: c.fmt(item.bill.amount) + ' · ' + dueLabel(item.daysRemaining) })
          ]));
        })(shown[j]);
      }
      up.appendChild(list);
      up.appendChild(el('div', { class: 'upcoming-foot' }, [
        el('button', {
          class: 'btn btn-quiet btn-sm', type: 'button', text: showAllUpcoming ? 'Show 30 days' : 'Show 90 days',
          onclick: function () { showAllUpcoming = !showAllUpcoming; render(); }
        })
      ]));
      root.appendChild(up);

      var st = el('p', { class: 'section-note', role: 'status', 'aria-live': 'polite' }, [
        el('span', { text: status || 'Marking a bill paid writes the expense on the date you choose; it does not move money itself.' })
      ]);
      if (lastRemoved) {
        st.appendChild(el('button', {
          class: 'btn btn-quiet btn-sm', type: 'button', 'data-testid': 'btn-undo-bill', text: 'Undo',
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
    root.__ahbBills = api;
    var off = c.subscribe(function (ev) {
      if (ev && (ev.source === 'bills' || ev.source === 'clear' || ev.source === 'sample' || ev.source === 'storage' || ev.source === 'transactions')) {
        if (!root.contains(global.document.activeElement) || ev.source === 'clear') render();
      }
    });
    api.destroy = function () { off(); root.removeAttribute('data-bills-mounted'); delete root.__ahbBills; };

    render();
    return api;
  }

  function autoMount() {
    if (typeof global.document === 'undefined' || !global.document) return;
    var slots = global.document.querySelectorAll('[data-bills-root], #bills-panel, .ahb-bills-slot');
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].getAttribute('data-bills-mounted')) continue;
      mount(slots[i]);
    }
  }
  if (typeof global.document !== 'undefined' && global.document) {
    if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', autoMount);
    else autoMount();
    global.document.addEventListener('ahb:mount', autoMount);
  }

  A.Bills = {
    list: data,
    get: find,
    add: add,
    update: update,
    remove: remove,
    restore: restore,
    markPaid: markPaid,
    upcoming: upcoming,
    totalDue: totalDue,
    monthlyCommitment: monthlyCommitment,
    daysRemaining: daysRemaining,
    dueLabel: dueLabel,
    cadences: CADENCES,
    mount: mount,
    render: autoMount
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = A.Bills; }
})(typeof globalThis !== 'undefined' ? globalThis : this);

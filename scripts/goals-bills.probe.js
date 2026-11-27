/* scripts/goals-bills.probe.js
 * The in-page half of scripts/check-goals-bills.mjs: drives the real app in
 * headless Chromium and returns one JSON report. Not shipped in app/.
 * Run it through the checker, which serves app/ and passes this file to
 * scripts/screenshots.mjs --eval.
 */
(async function () {
  var out = { steps: [], errors: [], fatal: null };
  function log(name, ok, detail) { out.steps.push({ name: name, ok: !!ok, detail: detail == null ? '' : String(detail).slice(0, 200) }); }
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var click = function (el) { if (!el) throw new Error('missing element to click'); el.dispatchEvent(new MouseEvent('click', { bubbles: true })); };
  var put = function (el, v) { if (!el) throw new Error('missing input'); el.value = v; };
  var go = async function (h) { location.hash = h; await sleep(320); };
  var store = function () { return window.AHB && window.AHB.store; };
  var txns = function () { var s = store(); return s ? s.getState().transactions : []; };
  window.addEventListener('error', function (e) { out.errors.push((e.message || 'err') + ' @ ' + (e.filename || '')); });
  window.confirm = function () { return true; };
  var rowFor = function (testid, needle) {
    return $$('[data-testid=' + testid + ']').filter(function (r) { return r.textContent.indexOf(needle) > -1; })[0];
  };

  try {
    await go('#/goals');

    log('sample-arrived', $$('[data-testid=goal-row]').length >= 3 && $$('[data-testid=bill-row], [data-testid=goal-row]').length > 0, $$('[data-testid=goal-row]').length + ' sample goals visible');
    var badge = $('[data-testid=sample-badge]');
    log('sample-labelled', badge && !badge.hidden, badge ? badge.textContent.trim() : 'no badge');
    log('goals-module-mounted', !!$('[data-goals-mounted]'), 'own module rendered the goals mount');

    /* add a goal, with a date */
    var form = $('[data-testid=goal-form]');
    put($('[name=goal-name]', form), 'Test caravan');
    put($('[name=goal-target]', form), '1200');
    put($('[name=goal-date]', form), '2027-06-01');
    click($('[data-testid=btn-add-goal]', form));
    await sleep(280);
    var mine = rowFor('goal-row', 'Test caravan');
    log('goal-added', !!mine, mine ? mine.textContent.replace(/\s+/g, ' ').slice(0, 150) : 'not found');
    log('goal-target-date', !!mine && /2027/.test(mine.textContent), mine ? (mine.textContent.match(/by [^·]+/) || [''])[0] : '');

    /* put money by */
    if (mine) { put($('[name=contribute-amount]', mine), '300'); click($('[data-testid=btn-contribute]', mine)); await sleep(280); }
    var after = rowFor('goal-row', 'Test caravan');
    log('goal-contribution', !!after && /300/.test(after.textContent), after ? (after.textContent.match(/\$300[^·]*/) || [''])[0] : '');
    var bar = after ? $('[role=progressbar]', after) : null;
    log('goal-progress-bar', !!bar && bar.getAttribute('aria-valuenow') === '30000', bar ? bar.getAttribute('aria-valuetext') : 'no bar');
    var histBtn = after ? $('[data-testid=goal-contributions]', after) : null;
    log('goal-contribution-count', !!histBtn && /Contributions \(1\)/.test(histBtn.textContent), histBtn ? histBtn.textContent : '');

    /* edit */
    var row2 = rowFor('goal-row', 'Test caravan');
    if (row2) { click($('[data-testid=btn-edit-goal]', row2)); await sleep(220); }
    var ef = $('[data-testid=goal-edit-form]');
    log('goal-edit-opens', !!ef, ef ? 'form open' : 'missing');
    if (ef) { put($('[name=goal-edit-target]', ef), '1500'); click($('[data-testid=btn-save-goal]', ef)); await sleep(280); }
    var row3 = rowFor('goal-row', 'Test caravan');
    log('goal-edited', !!row3 && /1,500/.test(row3.textContent), row3 ? (row3.textContent.match(/\$300\.00 of \$[\d,.]+/) || [''])[0] : 'gone');

    /* delete */
    var row4 = rowFor('goal-row', 'Test caravan');
    if (row4) { click($('[data-testid=btn-delete-goal]', row4)); await sleep(280); }
    log('goal-deleted', !rowFor('goal-row', 'Test caravan'), $$('[data-testid=goal-row]').length + ' goal rows left');

    /* bills */
    await go('#/bills');
    log('bills-module-mounted', !!$('[data-bills-mounted]'), 'own module rendered the bills mount');
    var bform = $('[data-testid=bill-form]');
    put($('[name=bill-name]', bform), 'Test water');
    put($('[name=bill-amount]', bform), '42.50');
    put($('[name=bill-day]', bform), '15');
    put($('[name=bill-cadence]', bform), 'monthly');
    click($('[data-testid=btn-add-bill]', bform));
    await sleep(300);
    var brow = rowFor('bill-row', 'Test water');
    log('bill-added', !!brow, brow ? brow.textContent.replace(/\s+/g, ' ').slice(0, 160) : 'not found');
    log('bill-days-remaining', !!brow && /In \d+ days|Due today|Due tomorrow|days late/.test(brow.textContent), brow ? (($('[data-testid=bill-days]', brow) || {}).textContent || '') : '');
    var up = $('[data-testid=bills-upcoming]');
    log('bill-upcoming-list', !!up && /Coming up/.test(up.textContent) && /Test water/.test(up.textContent), up ? up.textContent.replace(/\s+/g, ' ').slice(0, 120) : 'missing');

    /* mark paid -> a real ledger row */
    var before = txns().length;
    var brow2 = rowFor('bill-row', 'Test water');
    if (brow2) { click($('[data-testid=btn-post-bill]', brow2)); await sleep(400); }
    var after2 = txns();
    var posted = after2.filter(function (t) { return /Test water/.test(String(t.payee || t.note || '')); });
    log('bill-payment-in-store', after2.length === before + 1 && posted.length === 1, before + ' -> ' + after2.length + ' txns, ' + posted.length + ' for this bill');
    log('bill-payment-fields', posted.length === 1 && Number(posted[0].amount) === 42.5 && posted[0].kind === 'expense', posted.length ? JSON.stringify({ amount: posted[0].amount, kind: posted[0].kind, date: posted[0].date }) : 'none');
    await go('#/transactions');
    await sleep(400);
    var searchInput = $('[data-testid=search-input]');
    log('ledger-search', !!searchInput, searchInput ? 'present' : 'missing');
    if (searchInput) { put(searchInput, 'Test water'); searchInput.dispatchEvent(new Event('input', { bubbles: true })); await sleep(350); }
    log('bill-payment-in-ledger-view', /Test water/.test(document.body.textContent) && /42.50/.test(document.body.textContent), (document.body.textContent.match(/Test water/g) || []).length + ' mentions on screen');
    var nextDue = (AHB.Bills.list().filter(function (b) { return /Test water/.test(b.name); })[0] || {}).nextDue;
    log('bill-advanced', !!nextDue && nextDue > '2026-11-27', String(nextDue));

    /* clear everything */
    var clearBtn = $('[data-testid=btn-clear-data]');
    log('clear-control', !!clearBtn, clearBtn ? clearBtn.textContent.trim() : 'missing');
    if (clearBtn) { click(clearBtn); await sleep(500); }
    log('cleared-store', txns().length === 0 && AHB.Goals.list().length === 0 && AHB.Bills.list().length === 0, txns().length + ' txns / ' + AHB.Goals.list().length + ' goals / ' + AHB.Bills.list().length + ' bills');
    await go('#/goals');
    log('cleared-goals-view', $$('[data-testid=goal-row]').length === 0 && /No goals yet/.test(document.body.textContent), 'empty goals screen');
    await go('#/bills');
    log('cleared-bills-view', $$('[data-testid=bill-row]').length === 0 && /No bills yet/.test(document.body.textContent), 'empty bills screen');
    var loadBtn = $('[data-testid=btn-load-sample]');
    log('empty-offers-sample', !!loadBtn, loadBtn ? loadBtn.textContent.trim() : 'missing');
    var badge2 = $('[data-testid=sample-badge]');
    log('badge-hidden-when-empty', !!badge2 && badge2.hidden, 'sample badge hidden');

    /* reload the labelled sample */
    if (loadBtn) { click(loadBtn); await sleep(700); }
    var st2 = store().getState();
    var months = {};
    st2.transactions.forEach(function (t) { months[String(t.date).slice(0, 7)] = (months[String(t.date).slice(0, 7)] || 0) + 1; });
    log('sample-reloaded', st2.transactions.length > 40 && AHB.Goals.list().length >= 3 && AHB.Bills.list().length >= 5, st2.transactions.length + ' txns / ' + AHB.Goals.list().length + ' goals / ' + AHB.Bills.list().length + ' bills');
    log('sample-multi-month', Object.keys(months).length >= 3, Object.keys(months).sort().join(','));
    log('sample-badge-back', !$('[data-testid=sample-badge]').hidden, 'badge visible again');
    await go('#/goals');
    log('sample-goals-view', $$('[data-testid=goal-row]').length >= 3, $$('[data-testid=goal-row]').length + ' goal rows');
  } catch (err) {
    out.fatal = String((err && err.message) || err);
  }
  out.errors = out.errors.slice(0, 5);
  return JSON.stringify(out);
})()

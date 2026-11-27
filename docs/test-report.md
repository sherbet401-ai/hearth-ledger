# Browser test report — Ruled household budget site

Owner: w20 (TEST). Harness: [scripts/e2e.mjs](/space/spaces/sp_mwz5xaloin123f/work/scripts/e2e.mjs).

Last full run: **2026-11-27T17:38Z**, against the working tree at that moment
(`app/index.html` 26df1c289ac3, `app/js/app.js` 888f82d150f3 with the three fixes below,
`store.js` cc0deb789968, `bills.js` 2c3ed5977660, `goals.js` b3774144ae4c,
`charts.js` bbef58bed30d, `sample-data.js` a2cc46a75a2f; `app/` is 401,931 bytes).

Result: **32 checks, 32 pass, 0 fail, 0 skip**, on two consecutive runs (17:36Z and 17:38Z)
that produced the identical set of results. Zero console messages, zero uncaught exceptions,
zero failed requests and zero cross-origin requests across 62 requests in each run.

## How to run

```sh
node scripts/e2e.mjs                      # all 32 checks, desktop then 390px
node scripts/e2e.mjs --json out.json      # plus the machine-readable run
node scripts/e2e.mjs --only "income:"     # only the steps whose name matches
node scripts/e2e.mjs --probe "<expr>"     # load the page, evaluate one expression, print it
node scripts/e2e.mjs --app app            # serve another directory
```

Exit code is 1 when any check fails, so it works as the gate. It needs nothing but Node 22.

* Serves `app/` over 127.0.0.1 on an ephemeral port from the script's own static server,
  with `cache-control: no-store`, so nothing is cached between runs.
* Resolves Chromium from a fixed list of **absolute** paths (`/usr/lib/chromium/chromium`
  first, then `/usr/bin/chromium`, `/usr/bin/google-chrome-stable`, `/usr/bin/google-chrome`,
  the macOS Chrome bundle). It never reads `PATH` and never spawns a shell to look for a browser.
* Fresh browser profile per run, so the first visit (sample data) is reproduced every time.
* Every press is a real `Input.dispatchMouseEvent` at the element's own box; every field is
  filled by focusing it with a press and using a real editing command (`Ctrl+A`,
  `Input.insertText`). Before a press the harness checks `document.elementFromPoint` against the
  marked target and retries with a fresh box, so a list that re-renders under the pointer cannot
  silently send the click to the wrong row.
* Desktop pass 1280x900; phone pass 390x844 with `deviceScaleFactor` 2, touch emulation and a
  mobile user agent.
* Captures console errors, page exceptions, `Log` errors, every request URL (cross-origin
  flagged), every 4xx/5xx response and every failed request across both passes.
* Runs a full pass at the end: the ledger adds, edits, deletes, budgets, charts, goals, bills,
  search, filters, export, clear, import and reload are all exercised in the same session.

## Result, feature by feature

| # | Feature | Result | Evidence from the last run |
|---|---------|--------|----------------------------|
| 1 | Opens from static files, month painted | PASS | title "This month · Ruled", heading "This month", month "Nov 2026" |
| 2 | Sample household loads and is labelled as sample | PASS | 112 entries, badge "Sample data", banner "Example figures, not your money…" |
| 3 | Monthly overview: income, spending, balance, savings | PASS | income 5,622.02, spending 2,076.24, balance 3,545.78, saved 5,060.00, 63.1% |
| 4 | Hand-written SVG charts draw | PASS | 3 charts, marks per chart 8 / 41 / 17, every asset same-origin, no chart library |
| 5 | Ledger lists the month, with search and four filters | PASS | 112 rows, search + kind + category + from + to present |
| 6 | Add an expense through the dialog | PASS | row shown, spending 2,076.24 → 2,088.58 |
| 7 | Picking a category in the dialog does not filter the ledger | PASS | ledger filter stayed "all" while the dialog changed category |
| 8 | Edit an expense (amount and note) | PASS | 12.34 → 57.25 (+44.91), row shows the new note |
| 9 | Delete an expense, Undo offered, totals return | PASS | row gone, Undo in the toast, spending back to 2,076.24 |
| 10 | Add an income through the dialog | PASS | row shown under "Salary", income 5,622.02 → 6,622.02 |
| 11 | Edit an income | PASS | 1,000 → 1,200 |
| 12 | Delete an income, totals return | PASS | row gone, income back to 5,622.02 |
| 13 | Create a category | PASS | category row and its budget row both appear |
| 14 | Rename a category | PASS | new name in the list, the budget row and the entry dialog |
| 15 | Set a monthly budget per category | PASS | limit $20.00 saved, progress reads 0% used |
| 16 | Go over the limit, see the over-budget state | PASS | `data-status="over"`, "Over by $10.00", bar "Spent $30.00 of $20.00. Over by $10.00." in its bad state |
| 17 | Charts update with new data | PASS | budget-vs-actual lists the new category, 30.00 → 35.00, all 3 charts still drawn |
| 18 | Create a savings goal and contribute | PASS | goal 1,000.00 with 250.00 put by |
| 19 | Add a recurring bill and post it | PASS | bill on the 12th, "Mark paid" writes the ledger row "E2E Internet · Utilities · −$40.00" |
| 20 | Search | PASS | 115 rows → 1 matching → 115 restored after clearing |
| 21 | Filters: kind, category, date | PASS | 8 income rows, 2 rows in one category, from-the-28th narrows further |
| 22 | Export | PASS | downloaded `ruled-ledger-2026-11-27.json`, 115 transactions, 14 categories, 4 goals, 9 bills |
| 23 | Clear data and start empty | PASS | stored 0 entries, empty state shown, charts blank, sample badge gone |
| 24 | Import the export back | PASS | 115 rows restored, goal, bill and renamed category all restored |
| 25 | Persistence across a reload | PASS | 115 entries, goal, bill and category still there |
| 26 | Desktop console and network | PASS | 0 console errors, 0 exceptions, 0 failed requests, 0 foreign requests in 46 requests |
| 27 | Phone: every screen fits 390x844 | PASS | all six routes, no horizontal overflow |
| 28 | Phone: tabs reachable, screens paint | PASS | 6 tabs, all six screens paint a heading |
| 29 | Phone: charts fit the width | PASS | 3 charts, none wider than 390px |
| 30 | Phone: add a transaction by tapping | PASS | row appears at 390px |
| 31 | Phone: delete it by tapping | PASS | row removed at 390px |
| 32 | Phone console | PASS | 0 console errors, 0 exceptions at 390px |

## Defects found in this pass, and what fixed them

The suite was red (21 pass / 10 fail) when this leg started. Every failure was a real defect in
`app/js/app.js`, not a harness artefact, and each one is now covered by the step named beside it.

1. **A control in the entry dialog also set the ledger filters** (steps 7, 10, 21).
   `onChange()` guarded the dialog's *kind* select with `t.form === form` but not its *category*
   select, so choosing "Groceries" for a new entry left `filters.category = "groceries"`: the
   ledger then read "20 of 113 entries" (five per month of that one category) and a new income
   under Salary was invisible. It also made a delete look like it did nothing. Fixed by returning
   early for every control inside the entry form, rebuilding the category options only when the
   kind changes.
2. **A pressed button froze the list it lived in** (steps 9, 12, 23, 31).
   `refreshAll()` skips any mount that contains `document.activeElement`, which is right while a
   field is being typed into but wrong for a button: a mouse-clicked Delete left the deleted row
   on screen (the store had already lost it), and "Clear filters" left the stale filter in the
   select. `deleteTransaction()` now repaints `txn-list` itself, and the `clear-filters` action
   repaints `txn-filters` and `txn-list`. The typing guard is unchanged.
3. **Clearing left the "Sample data" badge on screen** (step 23).
   `clearData()` did not call `updateChrome()`, so `app.settings.sample` went false but the badge
   stayed visible. Fixed by calling it after the clear.

While a defect was open, each of the affected steps failed with the exact action and the state
around it (the ledger's filter controls, the count line, the stored transaction count and the
last stored entry are all in the failure detail), which is how items 1 and 2 were isolated.

One thing worth a look, not a failure: a stack of two toasts can cover a button near the bottom
of a 1280x900 viewport, and the toast takes the click (the region is `pointer-events: none` but
each toast is not). The harness dismisses toasts before pressing, the way a person would, and
every step passes; it is a small polish item for whoever holds `app/css/components.css`.

## What this proves about the entry

* The site is one static document: every script, stylesheet and image it loads is a file under
  `app/`, served from the same origin; nothing is fetched from another origin (62 requests).
* All arithmetic is live: every add, edit and delete moves the overview totals by exactly the
  amount typed, and the charts redraw from the same data.
* The data really is in `localStorage["ruled.ledger.v1"]`: it survives a reload, exports to a
  complete JSON document, empties on Clear and comes back byte-for-byte on import.
* It works at 390px as well as at 1280px, with no sideways scroll on any of the six screens.

## Not covered here

* Screenshots, their pixel and byte limits, and the cover ordering (w9, `scripts/screenshots.mjs`).
* `main.ts`, `dossier.json`, determinism and the 993-file / 16 MiB budget (w10).
* The make.fun submission itself (w12).

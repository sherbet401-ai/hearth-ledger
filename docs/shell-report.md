# Shell report — index.html, css/, app.js

Owner: w16 (SHELL). Scope: `app/index.html`, `app/css/*.css`, `app/js/app.js`. Nothing else in `app/` was changed.

Last run: **2026-11-27 17:31Z**, against the tree in this workspace (`app/` 15 files, 400,897 bytes).

## What the shell is

**Ruled** — a household ledger. One page, hash routes, six screens: Overview, Transactions, Budgets, Goals, Bills, Data.
Top bar holds the wordmark, the sample-data badge, the month stepper and **Add entry**; the rail is a section nav on desktop and a bottom tab bar below 720px; a plain `<dialog>` records one entry; a toast region carries confirmations and Undo.

The contract is documented at the top of `app/js/app.js` and again on the Data screen, for anyone adding a module:

- `globalThis.RuledApp`: `bus` (`on/off/once/emit`), `state`, `commit(mutator, reason)`, `register(mount, { render, view })`, `route()`, `go(id)`, `refresh(mount?)`, `setMonth(ym)`, `openTransactionForm`, `deleteTransaction`, `toast`, `noteMissing`, `util`, `contract`.
- Named mount points per view (`ov-stats`, `ov-chart`, `ov-budgets`, `ov-recent`, `txn-filters`, `txn-list`, `txn-budgets`, `budget-summary`, `budget-list`, `category-manager`, `goal-list`, `bill-list`, `data-panel`, `view-actions`), each with a built-in renderer that steps aside when a module registers one.
- Events: `route:change`, `month:change`, `state:change`, `txn:submit`, `data:clear`, `data:import`, `app:ready`.
- Module bridges: `AHB.Goals`, `AHB.Bills` and `AHB.SampleData` auto-mount into their slot; `Overview`, `Charts` and `Budgets` are mounted through `mount(root, opts)`; `Ledger.cats` takes `category-manager`. A module whose output is missing the app's own hooks is skipped and the built-in renderer keeps the screen, so no view is ever lost.

## What this pass fixed

The part was left open with four defects on record (`docs/test-report.md`). Each is now addressed in `app.js`, the only file involved:

1. **Sample data was never loaded or labelled.** `boot()` now seeds the sample household on a first visit only (marker key `ruled.visited`), pulls it through `AHB.SampleData.load`, and labels it; `normalize` and `updateChrome` honour `settings.sample` or `meta.sample`, so the badge shows. `loadSample()` now reads `AHB.SampleData` (it looked for a `RuledSampleData` global that no module defines) and falls back to the built-in demo only when that module is absent. Clearing the ledger writes no new marker, so an emptied ledger stays empty on the next visit.
2. **Goals and bills never took their mount.** The bridge table demanded `[data-testid=goal-row]` / `bill-row`, which an empty list cannot have; both now accept the module's own add-form hooks, so the module owns the screen from the first visit.
3. **Category rename never reached the rest of the app.** With the bridge in place the rename does propagate; the shell now shows renamed categories in the ledger filter and budget list (checked below). The shell's own category select was only rebuilt when the dialog opened, so the filter/list were the two places a stale name could survive.
4. **An added or edited entry could miss the list.** `refreshAll()` skips a mount that contains the focused element; saving from a row left focus inside the list, so that list did not repaint. Saving now refreshes the ledger unconditionally before focus returns.

## Verification

`node scripts/shell-scenario.mjs` — **33 checks, 33 pass, 0 fail**, desktop 1280x900 then phone 390x844:

| Group | Result |
| --- | --- |
| boot, month, sample badge + banner | pass |
| overview income/spending/balance/savings, SVG charts (78 marks) | pass |
| 112-row ledger; add, edit, delete an entry | pass |
| search, kind filter | pass |
| 10 budget rows, over-limit flag, progress meter | pass |
| category add, rename, rename visible in the ledger | pass |
| goal create + $50 contribution | pass |
| bill create + post into the ledger as a real expense | pass |
| export JSON (113 entries), clear to empty, import back, reload persistence | pass |
| console/page errors, failed requests, cross-origin requests | 0, 0, 0, 0 |
| phone: no sideways scroll, 6 tabs, charts fit, add an entry | pass |

`node scripts/shell-check.mjs` — every route at 360, 414, 600, 768, 1024, 1280 and 1440 px: `scrollWidth` equals the viewport at every width, 0 console errors, 0 exceptions, 0 off-origin requests.

`node scripts/a11y-smoke.mjs` — axe-core with the WCAG 2.1 A/AA rules over all six routes at 1280 and 390 px: **0 violations**.

`node scripts/file-smoke.mjs app` — the same page opened straight from `file://` paints the overview, shows the sample badge and logs no console errors (classic scripts, no modules, nothing fetched).

`node scripts/check-gate.mjs --repo . --kit <kit>` — 8 rows pass: `app_files`, `references`, `js_parses`, `no_runtime_network`, `screenshots`, `dossier_matches`, `vendor_unchanged`, `no_secrets`.

## Known gaps in the shell's own behaviour

- `renderView` rebuilds the view on every route change, so a scroll position is not restored between routes (each screen starts at the top on purpose).
- The boot skeleton is a static block, not a timed minimum: on a warm cache the app paints immediately and the skeleton is removed within 190 ms.
- Below 720px the month stepper and the Add button share the top bar; at 360px the browser-zoom text size still fits, but the two labels truncate to icons only (the icons carry aria-labels).

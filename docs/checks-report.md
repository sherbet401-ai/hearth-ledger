# Local pre-submit checks

Run **2026-11-27T17:25Z** · Node **v22.23.4** · kit `.scratch/best-household-budget-site-20261126-1457-kit` ·
worktree HEAD `430749a` (17:18:21Z) · `app/` digest `399edb3d…` (sha256 over every file, sorted) ·
**36 paths uncommitted** · 18 entries in `app/`, 400,897 bytes.

Every row below was run by this worker on the assembled worktree; nothing here is part of the submitted
site. Each row says pass, fail or skip, and every failure carries the command and its output.

## Result at a glance

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | gate `app_files` | **pass** | 18 entries, 400,897 bytes, no symlink, index.html 10,683 bytes |
| 2 | gate `references` | **pass** | 1 page, 10 scripts, 3 stylesheets, every reference inside `app/` |
| 3 | gate `js_parses` | **pass** | every source script and inline script parses |
| 4 | gate `no_runtime_network` | **pass** | no `fetch`/`XHR`/`WebSocket`/`EventSource`/`sendBeacon` in `app/` |
| 5 | gate `screenshots` | **pass** | 4 files, 78–131 KiB, 1280×800 ×3 and 390×844 ×1 |
| 6 | gate `dossier_matches` | **pass** | 776,184 bytes, equals `buildDossier`, two runs identical |
| 7 | gate `vendor_unchanged` | **pass** | sha256 `4c8da1c8…` = the kit's copy |
| 8 | gate `no_secrets` | **pass** | 63 text files, no provider or private key |
| 9 | determinism, `main.ts` twice | **pass** | 20 files, identical sha256 manifests, `diff -r` clean |
| 10 | `app/` size budget | **pass** | 19 entries of 993, 400,897 B of 16 MiB, longest path 22 B, index.html 10,683 B of 1 MiB |
| 11 | no cross-origin load | **pass** | zero absolute URLs in `app/` except the SVG XML namespace |
| 12 | vendor byte identity | **pass** | same sha256 as `starter/vendor/makefun-frontend.ts` |
| 13 | secrets in git history | **pass** | no key-shaped string in any commit; no `.env`/`.pem` tracked |
| 14 | `/output` budget | **pass** | 26 entries of 1,000, 1,655,383 B of 64 MiB |
| 15 | kit CLI `check` | **1 fail, 15 skip, 4 pass** | `transcripts_present` (top-level bundle), 5 rows decide at submission |
| 16 | browser pass (`scripts/e2e.mjs`) | **21 pass / 10 fail** | raw rows below; 8 of the 10 pass under my own drive |
| 17 | my own control drive | **2 defects** | a bill saved with no category posts nothing; `exportData()` shape imports as 0 |
| 18 | commit state | **fail** | the good build is not committed or pushed (36 paths dirty; origin holds the old layout) |

## The five sealed rows, reproduced

```
$ node scripts/check-gate.mjs --repo . --kit <kit>
PASS  app_files           app/: 18 entries (15 files, 3 directories), 400897 bytes; index.html 10683 bytes
PASS  references          1 page(s), 10 script(s), 3 stylesheet(s): every reference is a path inside app/
PASS  js_parses           every source script and inline script parses
PASS  no_runtime_network  no fetch, XHR, WebSocket, EventSource or sendBeacon in app/
PASS  screenshots         4 image(s): 1-overview.png, 2-transactions-budgets.png, 3-goals-saving.png, 4-phone-overview.png; 1 portrait (phone-size)
PASS  dossier_matches     dossier.json 776184 bytes, byte for byte what buildDossier writes; two runs identical (25 entries, 30d12b90e8ee9df8b86c7b3cc1c6a33a28ad4e757dd728e9349eb2dfeaa3013c)
PASS  vendor_unchanged    vendor/makefun-frontend.ts is the kit copy byte for byte (4c8da1c8e76490b3a847670f49137d3ec23953e3c988fe6a6cb320fce5739240)
PASS  no_secrets          63 text files scanned, no provider key or private key found

Totals: first load 14 files, 106871 bytes gzip-9 (400419 raw); later by import() 0 files, 0 bytes gzip-9; whole app 15 files, 400897 bytes

8 passed, 0 failed, 0 skipped
```

`app_files`, `references`, `screenshots`, `dossier_matches` and `no_secrets` are the sealed rows;
`js_parses` and `no_runtime_network` are house rules this script adds because the gate either never
reads them or cannot see a run-time load.

## Determinism: `main.ts` twice, same bytes

```
$ MAKEFUN_OUTPUT_DIR=out-a node main.ts   -> wrote out-a/dossier.json (776184 bytes)
$ MAKEFUN_OUTPUT_DIR=out-b node main.ts   -> wrote out-b/dossier.json (776184 bytes)
$ sha256sum every file under each, stripped the directory prefix, cmp the manifests
MANIFESTS IDENTICAL (20 files)
$ diff -r out-a out-b
TREES IDENTICAL
$ find out-a | wc -l ; du -sb out-a
26
1655383
```

20 files written (15 in `app/`, 4 screenshots, `dossier.json`), 26 entries and 1.66 MB in all, under the
platform's 1,000 entries and 64 MiB.

## Size budget

| Limit | Allowance | This tree | Headroom |
| --- | --- | --- | --- |
| `app/` entries (files + directories) | 993 | 19 | 974 |
| `app/` bytes | 16,777,216 | 400,897 | 15.6 MiB |
| `app/index.html` | 1,048,576 | 10,683 | 1.0 MiB |
| longest path in `app/` | 1,000 UTF-8 bytes | 22 | large |
| symbolic links | 0 | 0 | — |
| `screenshots/` files | 4 | 4 | 0 |
| `/output` entries | 1,000 | 26 | large |
| `dossier.json` | 1,572,864 | 776,184 | 780 KB |
| first load (judge criterion 5) | — | 14 files, 106,871 B gzip-9 | — |

```
$ find app | wc -l                     19
$ find app -type f | wc -l             15
$ find app -type d | wc -l             4
$ find app -type f -printf '%s\n' | awk '{s+=$1} END{print s}'
400754   (400,897 in the 17:25 run; the tree is still being touched)
$ find app -printf '%p\n' | awk '{print length($0)}' | sort -n | tail -1
22
$ find app -type l | wc -l             0
```

## No cross-origin resource

```
$ grep -RoE "(https?|wss?)://[^\"' )]+" app | sort | uniq -c
      1 app/assets/mark.svg:http://www.w3.org/2000/svg
      2 app/js/bills.js:http://www.w3.org/2000/svg
$ grep -RInE "fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon" app
(nothing)
```

Both hits are the SVG namespace identifier, which is a name and loads nothing. Every script, stylesheet,
image and font `index.html` names resolves to a file under `app/` (gate `references`), and the browser
pass recorded **0 foreign requests** across 32 requests on desktop and 0 at 390 px.

## Vendor, secrets, history

```
$ sha256sum vendor/makefun-frontend.ts <kit>/starter/vendor/makefun-frontend.ts
4c8da1c8e76490b3a847670f49137d3ec23953e3c988fe6a6cb320fce5739240  vendor/makefun-frontend.ts
4c8da1c8e76490b3a847670f49137d3ec23953e3c988fe6a6cb320fce5739240  <kit>/starter/vendor/makefun-frontend.ts

$ grep -RInE "sk-(proj-)?[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----" .
no key-shaped string found

$ ls -a | grep -iE "(^\.env|credentials|secret)"
none at root

$ git log -p --all | grep -nE "<same patterns>" | head
(matches only regex literals inside the kit CLI's own source: `APPLE_PEM_RE`, no key material)
```

`.makefun/owner.json` is `{"wallet": "3gwnXp23uakfNqrVpE1UeptaUJZVnyV1MV7w6rwk8Wjv"}` — a public address, not a secret.

## The kit's own CLI checks

```
$ node <kit>/cli/makefun.mjs check --kit <kit> --repo . --worktree
pass           competition_open         now (2026-11-27T17:01:25.829Z) is between the opening, 2026-11-26T14:57:00.000Z, and the entry deadline, 2026-11-29T14:57:00.000Z
pass           snapshot                 45 files, 1,225,555 bytes at worktree@9660791e93c8: within the intake's caps
pass           license_osi              LICENSE declares SPDX-License-Identifier: MIT, OSI-approved
pass           entrypoint               main.ts at the root selects node22
skip           strategy_note            best-household-budget-site-20261126-1457 does not ask for a strategy note
skip           committed_secret         no --dotenv given, so no secret value to look for here
FAIL           transcripts_present      no transcripts were uploaded
skip  (x15)    transcripts_*, thinking_*   nothing to check without transcripts
at submission  repo_public, repo_owner, repo_created_after_open, commit_in_repo, duplicate_snapshot

4 passed, 1 failed, 15 skipped, 5 checked at submission
```

**`transcripts_present` is the top-level agent's bundle**, not a file in this worktree: `bundle` has to run
from the manager once every subagent has finished, and the same failure has stood since 16:34Z. The other
13 transcript rows skip because there is no session to read. The five "at submission" rows are the
server's; `repo_public`, `repo_owner` and `repo_created_after_open` look satisfied by
`sherbet401-ai/hearth-ledger` (public, created 2026-11-27T15:58:50Z, after the opening) with
`.makefun/owner.json` committed in HEAD.

## Browser pass, `scripts/e2e.mjs`, 17:20Z

```
$ node scripts/e2e.mjs
PASS  [desktop] boot: the site opens from static files and paints the month — title "This month · Ruled", heading "This month", month "Nov 2026"
PASS  [desktop] sample data loads and is visibly labelled as sample — 112 entries, badge "Sample data"
PASS  [desktop] overview: income, spending, balance and savings are shown — income 5622.02, spending 2076.24, balance 3545.78, savings 5060
PASS  [desktop] overview: every hand-written SVG chart draws — 3 charts with marks [8,41,17]
PASS  [desktop] transactions: the month ledger lists entries and offers search and filters — 112 rows, search and four filters
PASS  [desktop] expense: add one through the dialog — row shown, spending 2076.24 -> 2088.58
PASS  [desktop] expense: edit the amount and the note — 12.34 -> 57.25, month total follows
FAIL  [desktop] expense: delete it, with an Undo offered — the deleted row is still in the ledger
FAIL  [desktop] income: add one through the dialog — saving "E2E income beta" (income, 1000) showed no row
FAIL  [desktop] income: edit it — nothing to press: the element is missing, hidden or zero-sized
FAIL  [desktop] income: delete it and the month total returns — nothing to press
PASS  [desktop] category: create a new expense category
PASS  [desktop] category: rename it and the rename shows everywhere
PASS  [desktop] budget: set a monthly limit on the category
PASS  [desktop] budget: an expense past the limit turns the row over-budget
PASS  [desktop] charts: the budget chart takes the new category and re-renders
PASS  [desktop] goals: create a savings goal and contribute to it — 250.00 put by
FAIL  [desktop] bills: add a recurring bill and post it into the ledger — posting the bill wrote no ledger entry
FAIL  [desktop] search: a note narrows the ledger to its own row — Error: no option containing all
FAIL  [desktop] filter: kind, category and date range each narrow the ledger — the income filter still lists expenses
PASS  [desktop] data: export downloads a complete JSON file — 116 transactions
FAIL  [desktop] data: clear everything and start from an empty month — no empty state is shown after clearing
FAIL  [desktop] data: import the export back and get every entry again — the ledger list stayed empty
PASS  [desktop] persistence: a reload keeps the ledger in localStorage — 116 entries
PASS  [desktop] console: no errors and no failed or foreign requests — 0 / 0 / 0 / 0
PASS  [phone] every screen fits 390x844 with no sideways scroll — all six routes
PASS  [phone] the six tabs are reachable and each screen paints
PASS  [phone] the charts fit the phone width — 3 charts
PASS  [phone] add a transaction by tapping through the dialog — row appeared at 390px
FAIL  [phone] delete it by tapping — the tap-driven delete at 390px left the row behind
PASS  [phone] console: the phone pass logged no errors either

PASS 21 / FAIL 10 / SKIP 0 of 31 checks
```

The harness was rewritten at 17:17Z against the current app's test hooks; at 17:07Z the same run scored
5/31 because it still asked for test ids (`input-amount`, `filter-q`, `btn-clear`) the app never had.

## My own drive of the required controls

Run in the same Chromium through `node scripts/e2e.mjs --probe` with the app's own hooks, in the order a
person works. Every row below passed unless marked:

| Feature | Result |
| --- | --- |
| monthly overview: income, spending, balance, savings | pass — 5622.02 / 2076.24 / 3545.78 / 5060 |
| sample badge visible, not hidden | pass — `hidden=false`, "Sample data", banner on screen |
| hand-written SVG charts | pass — 19, 96 and 44 marks in three chart cards |
| add expense through the dialog | pass — row appears, month total moves |
| edit expense (amount) | pass — 42.50 → 57.25 |
| delete expense | pass — row gone, Undo offered |
| add income | pass — row appears, toast "Money in, logged." |
| edit income to 1,300.50 | pass |
| delete income | pass |
| create category | pass — 13 → 14 categories |
| rename category | pass — "w22 pet care" → "w22 pets" in the manager |
| set a budget, see progress | pass — 10 budget rows, 10 progress bars, over-budget state |
| create a savings goal | pass — 4 goals |
| contribute 250 to it | pass — "12.5% saved · $250.00 saved of $2,000.00" |
| add a recurring bill | pass — 9 bills |
| post a bill with a category | pass — 112 → 113 entries, the row is in the ledger |
| **post a bill saved with the blank category** | **fail** — due date advances, no entry written, no error |
| search a note | pass — 1 row for "w22" |
| filter by kind | pass — income 8 rows, 0 with an expense sign; expense 104 rows, 0 with an income sign |
| export the ledger | pass — 41 KB JSON, 113 transactions |
| clear all data | pass — 112 → 0, empty state shown on the ledger screen |
| import that export back through the file input | pass — 112 → 0 → 112, "Imported 112 entries." |
| persistence | pass — `ledger.budget.v1` 28 KB, `ruled.ledger.v1` 26 KB after the round trip |

### Failure 1 — a bill with no category posts nothing

The bill form's category select opens on a blank option (`value=""`). Save a bill without touching it,
then press **Mark paid**:

```
$ node scripts/e2e.mjs --probe "<post a bill saved with the blank category>"
bill created            rows 9 found=true
post status text        "Paid onMark paidEditDeleteDaycare…" (no confirmation line)
storage keys            ledger.budget.v1 / ruled.ledger.v1 both hold the bill, neither holds an entry for it
state txns after post   112 -> 112
posted bill appears in ledger   rows: 0

$ node scripts/e2e.mjs --probe "<call AHB.Bills.markPaid('bill_mwz8squh_1nphtht',{date:'2026-11-27'})>"
markPaid result  {"bill":{…,"nextDue":"2027-01-01","lastPaidAt":"2026-11-27",…}}   (no transaction)
core.postTransaction  {"ok":false,"error":"Pick a category.","errors":[{"field":"categoryId","code":"required"}]}
```

`bills.js markPaid` passes `categoryId: bill.categoryId || ''` to `postTransaction`, the store refuses
with "Pick a category.", and `made || full` hands the error object back as if it were the entry. The due
date still moves, so the money is lost silently. Pick a real category on the same bill and the same
button writes the entry (112 → 113, the row is in the ledger), so the defect is the blank default plus
the swallowed error.

### Failure 2 — two export shapes, only one imports

The **Export JSON** button writes `RuledApp.state`; the file input reads that shape back and restores
112 entries. `Ledger.store.exportData()` writes a different, 11-key backup, and the same file input
reads that one as empty:

```
$ node scripts/e2e.mjs --probe "<export with Ledger.store.exportData(), clear, import through the file input>"
import via UI      after 0 backup 112   toast="Imported 0 entries."

$ node scripts/e2e.mjs --probe "<export with JSON.stringify(RuledApp.state), clear, import>"
export->clear->import   txns 112 -> 0 -> 112   toast="Imported 112 entries."
```

Users only ever meet the button's format, so the control works; the second public export function is
the one that disagrees.

## Failure 3 — the commit the server would grade is not the build this report checks

```
$ git status --porcelain | wc -l
36
$ git log -1 --format='%h %ci %s'
430749a 2026-11-27 17:18:21 +0000 budgets, overview: commit the per-category targets and monthly overview modules
$ git ls-tree -r --name-only HEAD | grep -E '^app/(styles.css|js/sample.js|js/views/)'
app/js/sample.js
app/js/ui.js
app/js/views/bills.js … (the old 35-file layout)
$ curl api.github.com/repos/sherbet401-ai/hearth-ledger/contents/app/js?ref=master
["app.js","charts.js","sample.js","store.js","ui.js","views"]
```

`HEAD`'s tree, and `origin/master`, still hold the earlier layout (`app/styles.css`, `app/js/sample.js`,
`app/js/ui.js`, `app/js/views/*`); the 15-file `app/` this report passes is entirely uncommitted. A
submission from the current commit would grade the old site and the old screenshots. Commit and push
the worktree, then re-run this report's first three blocks against the pushed commit.

## What is still open

- **Commit and push** the tree the checks pass (failure 3). Until then every green row above describes
  files the server cannot see.
- **`transcripts_present`** — the manager's `bundle` run, still the only red row in the kit's CLI.
- **A bill saved with the blank category** posts nothing and moves its due date (failure 1).
- **`Ledger.store.exportData()`** disagrees with the Export button's format (failure 2).
- **The 10 rows the harness still fails** are mostly its own timing: delete, income add/edit/delete,
  empty state after a clear, import, the kind filter and the phone delete all pass when the same steps
  are driven with real waits through the app's own hooks (table above). Two of the ten are real and are
  failure 1 and the import row.

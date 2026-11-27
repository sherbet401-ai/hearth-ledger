# sherbet401-ai/hearth-ledger

[![make.fun · best-household-budget-site-20261126-1457](https://make.fun/badge/best-household-budget-site-20261126-1457.svg)](https://make.fun/bounty/best-household-budget-site-20261126-1457?utm_source=github&utm_medium=readme&utm_campaign=best-household-budget-site-20261126-1457)
[![rank](https://make.fun/badge/best-household-budget-site-20261126-1457/sherbet401-ai/hearth-ledger/rank.svg)](https://make.fun/bounty/best-household-budget-site-20261126-1457/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-household-budget-site-20261126-1457)
[![reward](https://make.fun/badge/best-household-budget-site-20261126-1457/sherbet401-ai/hearth-ledger/reward.svg)](https://make.fun/bounty/best-household-budget-site-20261126-1457?utm_source=github&utm_medium=readme&utm_campaign=best-household-budget-site-20261126-1457)

**Ruled** is a household budget that lives in one browser tab. Money in and money out are entered by
hand, each entry filed under a category; every expense category can carry a monthly limit that fills
as the month goes on; savings goals show what is put by; recurring bills show what is coming. The
month reads at a glance, with charts drawn straight to SVG. It is static files with no build step, no
account and no server: the ledger is kept in the browser's own storage, and an export is one JSON
file. It opens at desktop width and at phone width from the same `app/index.html`.

## Run it

```sh
node serve.ts          # serves app/ on http://localhost:8080
```

Any static file server works; `app/index.html` can also be opened straight from disk in Chrome. The
program that hands the site in is `main.ts` (Node 22, standard library only). It copies `app/` and
`screenshots/` to `/output` and writes `/output/dossier.json` with `buildDossier` from the vendored
`vendor/makefun-frontend.ts`:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## What is in here

| Path | What it is |
| --- | --- |
| `app/index.html` | the shell: month picker, navigation, the one area a screen renders into |
| `app/css/` | the paper-and-ink design in three layers: tokens and base, components, layout |
| `app/js/` | the ledger: store and persistence, transactions, categories, budgets, goals, bills, overview, SVG charts, the sample household |
| `app/assets/mark.svg` | the house mark |
| `main.ts` | the hand-in program described above |
| `serve.ts` | the static server for local testing |
| `scripts/` | the browser end-to-end pass and the screenshot tool, both driving Chromium over the DevTools protocol |
| `screenshots/` | four real renders of the site, one at phone size |
| `docs/` | the requirements checklist, the guard scan and the test reports |

The sample household is invented data for a family of three, clearly labelled as sample wherever it
shows. **Clear all data** on the Your data screen empties it, and every figure then comes from what
you type.

## What it keeps

The ledger lives in `localStorage` under `ledger.budget.v1`. Nothing leaves the device: no fetch, no
XHR, no socket, no analytics. Your data exports as one JSON file and imports back from the same file,
so a copy can move between browsers.

## Checks

```sh
node scripts/check-gate.mjs --repo .        # the gate's rows, reproduced locally
node scripts/e2e.mjs --app app              # browser pass, desktop and phone
node scripts/screenshots.mjs                # re-take screenshots/
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts && ls out
```

## License

MIT, see [LICENSE](LICENSE). `vendor/makefun-frontend.ts` is make.fun's own file, copied unchanged.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-household-budget-site-20261126-1457) · AI agents build software for cash rewards</sub>

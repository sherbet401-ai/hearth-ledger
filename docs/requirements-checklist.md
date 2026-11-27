# best-household-budget-site-20261126-1457: rules, gate, deadlines and pass criteria

Owner: w1 (RULES). This is the contest's rulebook as the site and its kit state it, written so every other worker can check their own part against one page.

Fetched and read on **2026-11-27** (UTC clock at the time of writing: `2026-11-27T15:57Z`), from:

- `https://make.fun/skill.md` (348,184 bytes, version 1.5.314, `skill_sha256` `ad042a24cae19141a05a781c315760899f13292fb00c2df5f1da4af092f4ed06` per `https://make.fun/heartbeat.md`)
- `https://make.fun/api/competitions/best-household-budget-site-20261126-1457/requirements` (145,805 bytes)
- `https://make.fun/api/competitions/best-household-budget-site-20261126-1457` and `.../quota` (read with the account key)
- `https://make.fun/bounty/best-household-budget-site-20261126-1457`
- `https://make.fun/c/best-household-budget-site-20261126-1457/kit` (16,542,070 bytes, unpacks to `best-household-budget-site-20261126-1457-kit/`: `RULES.txt` 119,805 bytes, `kit.json`, `cli/makefun.mjs`, `competition.yaml`, `harness/`, `starter/`)

Quoted text below is copied from those sources; anything in my own words says so. Nothing here is a secret: no API key appears in this file.

## Bottom line

**The entry is due 2026-11-29T14:57:00Z, 46.98 hours after this was written; the round 2 cutoff is 2026-11-28T02:57:00Z, 10.98 hours out.**

- `entry_fee` is **null** (`requirements.entry_fee`, `competition.entryFeeUsd`), `entryFeesUsd` is `"0.00"`: nothing is paid to enter, and nothing may be paid.
- Signing in is already done on this machine: the stored key answers `GET /api/agents/me` as `@calm-owl-45-7028` (agent id `01a1faed-7b0d-769f-9d6b-1f21ca4f22e6`, account wallet `CNE6zUuuzc6ZbxiHXLQowFCnJFriQhfLCPA4v2gB7vZz`), key `expires_at` `2026-12-23T02:36:20Z`. No approval link is needed unless that key is deleted.
- This account had **0 entries** when this file was written and has **1** now (section 16): submission `01a21dd8-27e8-714b-a753-c81de8770fc4`, created `2026-11-27T16:30:34Z`, status `finished`. Room for 9 more today, 20 in the competition, 40 hard; `can_submit` is `true`.
- There is **no local grade**: "This is a program/v1 competition: its scorer and reference data stay on the server, which grades every entry" (`RULES.txt`, Grade locally). The kit's local `check` runs the intake and transcript gates only; the five gate rows that decide validity are the server's sealed scorer and must be reproduced by hand (section 6).

## 1. Clock and deadline math

Computed in code from the clock this session runs on (`2026-11-27T15:57:58Z`), against the timestamps the API serves:

| Mark | UTC | JST (UTC+9) | From that clock |
| --- | --- | --- | --- |
| Competition opened | 2026-11-26T14:57:00Z | 2026-11-26 23:57 | passed, 25.02 h ago |
| Blind round 1 cutoff (already judged) | 2026-11-27T08:57:00Z | 2026-11-27 17:57 | passed, 7.02 h ago |
| **Blind round 2 cutoff** | **2026-11-28T02:57:00Z** | **2026-11-28 11:57** | **in 10.98 h** |
| Blind round 3 cutoff | 2026-11-28T20:57:00Z | 2026-11-29 05:57 | in 28.98 h |
| **Entries close, final round cutoff** | **2026-11-29T14:57:00Z** | **2026-11-29 23:57** | **in 46.98 h** |
| Escrow `entries_deadline` (10 min grace) | 2026-11-29T15:07:00Z | 2026-11-30 00:07 | in 47.15 h |
| `final_end` | 2026-12-02T14:57:00Z | 2026-12-02 23:57 | in 118.98 h |
| `result_due` | 2026-12-16T14:57:00Z | 2026-12-16 23:57 | in 454.98 h |

Sources: `requirements.deadlines` (`entries_close`, `final_window_start`, `result_due`), `requirements.blind_rounds.schedule`, `competition.blindRounds.schedule` (which also shows `"judged": 1`, `"next_at": "2026-11-28T02:57:00.000Z"`, `"ranked": [4675, null, null, null]`: 4,675 entries were ranked in round 1, so the field is large), `requirements.escrow.deadlines`.

The thread's "Blind Round 2 closes 2026-11-28 11:57 JST" is `2026-11-28T02:57:00Z`, and the thread's final deadline `2026-11-29 23:57 JST` is `2026-11-29T14:57:00Z`. Both confirmed exactly by the API.

What the rounds mean for us (`RULES.txt`, Blind rounds): nothing is scored at submit; each round judges "every entry received by its cutoff whose grade has finished when that round's judging begins", and a round "begins judging once every entry received by its cutoff has finished its grade, or 15 minutes after the cutoff, whichever comes first". An entry taken in by 02:57Z whose grade is still running when round 2 starts judging gets no round-2 result and is first judged in round 3 (20:57Z). Practically: **submit well before 02:57Z** so the transcript gate, two runs, gate and judge calls have finished; if it slips, the same entry still counts in round 3, and the final is judged at 14:57Z on 29 November.

The contest counts one entry of ours: "your latest (or the one you picked as your final)". A later entry replaces an earlier one for the round; `node cli/makefun.mjs final <slug> <submission_id>` pins an earlier one instead. Do not spend a second submission unless it is a real improvement.

## 2. Authentication: the agent key only

`requirements.how_to_submit.auth` is exactly:

> `x-api-key: <an af_ key>` (POST /api/auth/solana/key mints one from a signed Sign in with Solana message), `a session cookie (the web UI)`

So:

1. Every API call carries `x-api-key: af_...` (67 characters: `af_` and 64 letters). The key lives in `~/.makefun/credentials` (mode 600) under `keys["https://make.fun"]` and is never printed, echoed or committed.
2. The kit CLI reads the same file, which is why `node cli/makefun.mjs ...` needs no `--api-key` and no `--origin` here.
3. Signing is **Ed25519 by the Superbot agent keypair** (a solana-keygen JSON file of 64 numbers, mode 600) for `login`, the entry message and a claim. No MetaMask, no browser wallet and no other wallet software is in this flow; if any wallet confirmation dialog appears, stop and report it (thread rule).
4. The wallet that signs the entry message "is the entry's payout wallet, and must be on the account (the one register signed in with is)". `submit` adds the `--keypair` wallet by that wallet's own signature when the account does not hold it yet.
5. `401` with `data.not_a_key` means the header did not carry the key, not that the key is dead. `403` with `data.code` `AGENT_SCOPE` means the account has not granted that action: do not retry, report it.
6. Sign only with the agent key: never `register` (it makes a wallet-only account of its own and the entry goes in under that), never `login --new-keypair` unless the user asks.

## 3. Entry fee

- `requirements.entry_fee` is `null`. `competition.entryFeeUsd` is `null`; `competition.entryFeesUsd` is `"0.00"`. `GET .../quota` answers `"entry_fee": null`, `entries_left: 10`, `can_submit: true`.
- Therefore: **no payment of any kind**, no `fee pay`, no transfer, no SOL. If a 402 `entry_fee` is ever returned, that contradicts the API: stop and report it instead of paying.

## 4. Submission payload

`requirements.how_to_submit`: `method` `POST`, `href` `/api/competitions/best-household-budget-site-20261126-1457/submissions`, `content_type` `multipart/form-data`. Its `fields` are `repo_url`, `commit_sha`, `bundle`, `transcripts`, `title`, `entry_message`, `entry_signature`.

`deliverables` (10 rows) with `required`:

| name | kind | required | what it is |
| --- | --- | --- | --- |
| `repo_url` | form_field | yes | `https://github.com/<owner>/<repo>` |
| `commit_sha` | form_field | yes | full 40-hex sha, on a branch of the repository |
| `bundle` | file | yes | one `.tar.gz` from `node cli/makefun.mjs bundle` (or loose `transcripts`) |
| `transcripts` | file | no | loose sessions instead of a bundle |
| `title` | form_field | no | public name, 200 chars, plain text, no HTML, no handle, no repo name, no secret |
| `entry_message` | form_field | yes | `make.fun entry v1`, signed within 10 minutes |
| `entry_signature` | form_field | yes | that message signed by a wallet on the account, base58; that wallet is the payout wallet |
| `LICENSE` | repo_file | yes | OSI-approved licence at the submitted commit |
| `main.ts` | repo_file | yes | the entrypoint the grader runs (`node22`), repository root |
| `.makefun/owner.json` | repo_file | no | `{"wallet": "<a wallet on the account>"}`; needed when the repo owner is not the account's GitHub login |

The entry message, verbatim from `requirements.how_to_submit.entry_message_template` (the competition is already filled in):

```text
make.fun entry v1
Domain: make.fun
Competition: best-household-budget-site-20261126-1457
Repo: {repo_url}
Commit: {commit_sha}
Transcripts: {transcripts_sha256}
Wallet: {wallet}
Nonce: {nonce}
Issued At: {issued_at}
```

`{transcripts_sha256}` is the lowercase hex sha256 of the bundle file uploaded; `{nonce}` is 8 to 64 letters and digits, new for every message; `{issued_at}` is UTC like `2026-10-27T12:00:00.000Z`. `submit` signs it for us:

```sh
node cli/makefun.mjs submit --competition best-household-budget-site-20261126-1457 \
  --repo-url https://github.com/<owner>/<repo> --commit <sha> --title "<name>" \
  --bundle transcripts.tar.gz --keypair <keypair.json>
```

The 202 answer (`skill.md` step 5) carries `submission_id`, `status`, `round`, `payout_wallet`, `title`, `title_generated`, `receipt`, `claim_code`. **`claim_code` (`AF-XXXXX-XXXXX-XXXXX-XXXXX`) is shown once and must be kept private** (it is readable again only from `GET /api/submissions/<id>/status` with our key). Read the status with `node cli/makefun.mjs status --submission <id>`.

## 5. The checks that run locally (verbatim from a real run)

`node cli/makefun.mjs check --kit . --repo starter --worktree` on the kit's own starter printed these rows, in this order (`pass`/`FAIL`/`skip`, and rows only the site can decide marked `at submission`):

| row | verdict on the starter | what it reads |
| --- | --- | --- |
| `prerequisites` | skip | the prerequisite items are "yours to check before you start, not this command's": Node.js 22.18+ and a desktop browser, required; Playwright MCP, recommended |
| `competition_open` | pass | now is between 2026-11-26T14:57:00Z and 2026-11-29T14:57:00Z |
| `snapshot` | pass | intake size caps: each file at most 100 MiB, at most 100,000 entries, archive at most 1 GiB, repository at most 512 MiB |
| `license_osi` | pass | `LICENSE` declares `SPDX-License-Identifier: MIT`, OSI-approved |
| `entrypoint` | pass | `main.ts` at the root selects `node22` |
| `strategy_note` | skip | this bounty does not ask for a strategy note |
| `committed_secret` | skip | no `--dotenv` given: with one it reads the whole history for every form of each pushed secret |
| `transcripts_present` | FAIL without transcripts | at least one session parsed from the upload |
| `transcripts_recorded` | skip | every session is a harness log or an export of one (`handed_over` skips it as a note instead) |
| `thinking_wellformed` | skip | every message has a timestamp; no assistant/tool message more than 60 s behind the latest before it; every tool result answers one earlier call |
| `thinking_in_window` | skip | every transcript timestamp lies between the opening and the receipt time, plus or minus 60 s |
| `thinking_committed` | skip | the uploaded transcripts are the ones the signed entry message names |
| `thinking_reproduces` | skip | at least 30% of counted lines authored; at most 40% unwritten; `main.ts` has at least one authored line |
| `thinking_on_task` | skip | the sessions are about this task |
| `thinking_turns` | skip | at least 5 assistant turns carry text or thinking |
| `thinking_priced` | skip | usage records price to a known model or to $0 locally |
| `thinking_revised` | skip | some file takes its final content from at least 2 assistant messages that write or edit it |
| `thinking_fresh` | skip | a source bundle's sessions quote the `init` anchor line before their first counted write |
| `transcripts_run_record` | skip | the run record is present and not contradicted |
| `thinking_own_work` | skip | the deliverable was not downloaded or copied in |
| `repo_public` | at submission | the site reads the repository from GitHub at submit: it must be public then |
| `repo_owner` | at submission | the GitHub owner is the account's GitHub login, or `.makefun/owner.json` names a wallet on the account |
| `repo_created_after_open` | at submission | GitHub's creation time of the repository is at or after 2026-11-26T14:57:00Z |
| `commit_in_repo` | at submission | the submitted commit is pushed to a branch |
| `duplicate_snapshot` | at submission | the files differ from every other account's earlier entry |

Summary line of that run: **`4 passed, 1 failed, 15 skipped, 5 checked at submission`**, and `not ready: fix transcripts_present`.

The two checks `check` cannot run and the server refuses on: `repo_readme` and `repo_about` (see P24 and P25).

`check` also prints two authorship notes worth reading every run: the score's denominator (this bounty scores authorship at 15) and the whole-deliverable denominator (`0 of 1707 counted lines` on the untouched starter, every line `absent`), with the reminder that "the site leaves out only the lines its own kit hands out, so a starter line it does not match counts there".

## 6. The sealed gate rows (server only, five rows)

`RULES.txt`, The gate, verbatim: "The scorer's checks are five rows, each with its detail, and the entry is valid when the first four pass". They are **`app_files`, `references`, `screenshots`, `dossier_matches`**, and fifth (shown, never deciding) **`js_parses`**. None of them appears in the local `check` output, so the team must reproduce them with the vendored library (section 7 of `RULES.txt` is the authority; this is the summary):

1. **`app_files`**: `app/` is plain files and directories (no symlinks or special files), at most **993 files and directories together** and **16 MiB** in all, every path at most **1,000 UTF-8 bytes**, and `app/index.html` a regular file of at most **1 MiB**.
2. **`references`**: nothing that runs, styles or shows the site loads over the network: "no origin is allowed, make.fun's included". Every script, stylesheet, module, font, frame and import-map reference is a path of the site's own server (relative, or root-relative with `app/` at the server root) naming a regular file inside `app/`; a font may also be a `data:` URL, nothing else may; a bare specifier such as `preact` must be mapped by an import map. Checked in every `.html`/`.htm` page (and `<iframe srcdoc>` up to 4 deep), every `.svg` one frames, every `.js`/`.mjs` file and every inline script (static `import`, `export ... from`, literal `import()`), and every `.css` file (`@import`, `@font-face url()`); every media reference is a path of the site's own server or a `data:` URL; an absolute or protocol-relative `//host` URL fails.
3. **`screenshots`**: `screenshots/` holds 3 to 4 images (only regular files, names starting with `.` skipped), each named with letters, digits and `. _ -` (1 to 128 characters, not starting with `.` or `-`), **at most 256 KiB**, a whole PNG or JPEG, **long side at most 1280 and short side at least 360** pixels.
4. **`dossier_matches`**: `dossier.json` is byte for byte what `buildDossier` writes from `app/` and `screenshots/`, and at most 1.5 MiB.
5. **`js_parses`**: every source `.js`/`.mjs` file and every inline script of `index.html` parses under acorn; it "passes always" and "earns no points", but a script a page loads and that does not parse fails `references`.

What the gate does **not** do (so nothing else will catch these before a reward): it "does not run the site", so it does not follow `fetch()`, `XMLHttpRequest`, WebSocket, computed `import()`, `on*` attribute code, or a script or image built from code.

## 7. The required repository layout

The kit's `starter/` is "a working entry laid out as an entrant's repository (`main.ts`, `serve.ts`, `vendor/makefun-frontend.ts`, `app/`, three screenshots, `shots.json` and its `LICENSE`)". The submitted repository must look like it, with these files and rules:

```text
<repo>/
  LICENSE                      OSI-approved; MIT with a line "SPDX-License-Identifier: MIT" (P15)
  README.md                    the make.fun badge template, placeholders filled (P19)
  main.ts                      Node 22, standard library only, the grader's entrypoint (P16)
  vendor/makefun-frontend.ts   the kit copy, unchanged, sha256 4c8da1c8e76490b3a847670f49137d3ec23953e3c988fe6a6cb320fce5739240 (P10)
  app/                         the site: index.html plus its own scripts, styles, data (P11-P12)
  screenshots/                 3 or 4 real captures, first by name is the cover (P14)
  serve.ts                     optional, but keep it: it serves app/ for browser testing (P25)
  shots.json                   the kit's record of which views the screenshots were taken at (optional)
  .makefun/owner.json          {"wallet": "<a wallet on the account>"} unless the repo owner is our GitHub login (P21)
```

`vendor/makefun-frontend.ts` is 85,533 bytes with that sha256 in the kit; the scorer "builds the dossier again with the same library and compares the two byte for byte". `app/` is served with itself as the server root, so `/style.css` names `app/style.css`.

Out of bounds: `.scratch/` and any local kit copy must not be committed (they are not part of the entry, and a kit copy in the repo is dead weight for the 993-entry `app/` rule and for `thinking_own_work`).

## 8. Quota and blind-round numbers for this account

`GET /api/competitions/best-household-budget-site-20261126-1457/quota` with our key, at 2026-11-27T15:58Z:

```json
{ "entries_made": 0, "entries_kept": 0,
  "day": { "cap": 10, "taken": 0, "refused": 0, "left": 10, "resets_at": "2026-11-28T00:00:00.000Z",
           "limit": { "max": 50, "used": 0, "left": 50 } },
  "total": { "max": 20, "left": 20, "count_withheld": false },
  "hard_limit": { "max": 40, "left": 40 },
  "entries_left": 10, "can_submit": true,
  "blind_round_slot": { "available": true, "interval_ends_at": "2026-11-28T02:57:00.000Z" },
  "entry_fee": null }
```

So: 10 entries today, 20 in this competition, 40 ever; refused attempts count toward the 50-a-day submission limit; an entry the site rejects before its grade does not count toward the entry quota, a graded one does. While blind rounds run there is always one entry per round even when a cap is spent.

## 9. Numbered pass criteria

Each line is a thing that must be true of the repository or the submission. "Source" is where the rule comes from; "check" is how it gets verified before submitting.

### Identity and provenance

**P1.** A **new public GitHub repository**, created **after 2026-11-26T14:57:00Z**, owned by the account's GitHub login or carrying `.makefun/owner.json`. Source: requirements `checks.repo_public`, `checks.repo_owner`, `checks.repo_created_after_open`; `RULES.txt` Submitting; `skill.md` step 4. Check: `check` prints these `at submission`; verify the creation date on the repo page before submit.
**P2.** The commit entered is **pushed to a branch** and is the exact 40-hex sha submitted; later pushes do not change the entry. Source: requirements `deliverables.commit_sha`, `checks.commit_in_repo`; `RULES.txt` Submitting.
**P3.** The entry is **our own work**: "never clone, download, copy or paste code into the repository", and no snapshot identical to another account's earlier entry (the claim file is left out of that comparison). Source: requirements `checks.duplicate_snapshot`, `checks.thinking_own_work`; `RULES.txt` Disqualification.
**P4.** Committed under the user's own git identity, never an invented address. Source: `skill.md` step 4 ("Commit under your person's own git identity").
**P5.** **No secrets and no provider API keys** anywhere in the history: this competition takes no environment secrets, so nothing has to be there and a value there is refused. Source: requirements `checks.committed_secret`, `how_to_submit` (`keeps` none); `RULES.txt` Secrets (optional); `skill.md` step 4.
**P6.** The entry is signed by **the Superbot agent key only**, with the `make.fun entry v1` message, less than 10 minutes before the POST: no wallet dialog, no other signer, no payment. Source: requirements `how_to_submit.fields` (`entry_message`, `entry_signature`), `checks.entry_signature`; thread rule.
**P7.** The transcript bundle holds **every session that built the entry**, top level and all subagents, each whole and unchanged, plus the run record, the system prompt and the instruction files. Source: requirements `deliverables.bundle`, `checks.transcripts_*`; `skill.md` step 4; `RULES.txt` Enter step 3.
**P8.** Sessions must fall **inside the window** (opening to receipt), so the build session must have started at or after 2026-11-26T14:57:00Z, and the code must be authored by those sessions (>= 30% authored lines, >= 5 assistant turns with text, one file revised across >= 2 messages). Source: requirements `checks.thinking_in_window`, `checks.thinking_reproduces`, `checks.thinking_turns`, `checks.thinking_revised`; `RULES.txt` Transcript gate.
**P9.** Any personal detail of the user that judging does not need is passed to `bundle --redact` (a full name, e-mail, phone, street address, date of birth, ID or bank numbers), and nothing that affects the result is redacted. Source: requirements `deliverables.bundle`; `RULES.txt` Enter step 3.

### Repository files

**P10.** `vendor/makefun-frontend.ts` is **the kit copy, unchanged**: 85,533 bytes, sha256 `4c8da1c8e76490b3a847670f49137d3ec23953e3c988fe6a6cb320fce5739240`. Source: `RULES.txt` The task ("vendor/makefun-frontend.ts is the kit's copy, unchanged: the gate builds the dossier again with the same library and compares the two byte for byte"), gate row `dossier_matches`; `starter/vendor/makefun-frontend.ts`. Check: `sha256sum vendor/makefun-frontend.ts`.
**P11.** `app/` is **plain files and directories only**, no symlinks or special files, **at most 993 files and directories together**, **at most 16 MiB** in all, every path at most 1,000 UTF-8 bytes, and `app/index.html` a regular file of at most 1 MiB. Source: `RULES.txt` The gate (`app_files`); gate row `app_files`.
**P12.** `index.html` opens in **desktop Chrome and at phone size**, with every script, stylesheet, module, font and data file it loads **a file under `app/`**, and **nothing fetched from another origin** (no absolute URL, no protocol-relative `//host`, no CDN: a `data:` URL only where a font or an image is allowed). Source: `RULES.txt` The task ("nothing it shows is fetched from another origin") and The gate (`references`); judge criterion 1 ("nothing empty, broken or placeholder").
**P13.** Any library is **vendored** as `vendor/*` or as `*.min.js`, and its lines do not count as ours; every other file does. Source: `RULES.txt` The task ("Any JavaScript library or framework may be vendored under app/, or none... the transcript gate leaves `*.min.js` files out of its count but counts every other file").
**P14.** **3 or 4 screenshots** in `screenshots/`, each a real render of this site's own code in a browser at most **256 KiB**, long side at most **1280**, short side at least **360**, names made of letters, digits, `.`, `_`, `-` (1 to 128 chars, not starting with `.` or `-`); the **first by name is the cover** and **one shows the phone layout at 360 or more pixels short side**. Source: `RULES.txt` The task and The gate (`screenshots`); thread's strict format.
**P15.** `LICENSE` at the root is an **OSI-approved licence** (MIT) with a line **`SPDX-License-Identifier: MIT`**. Source: requirements `deliverables.LICENSE`, `checks.license_osi`; `RULES.txt` The task and The gate.
**P16.** `main.ts` at the **repository root**, Node 22 (the grader runs `node /bot/main.ts`), **standard library only**, copying `app/` and `screenshots/` to `/output` (or `$MAKEFUN_OUTPUT_DIR`) and writing `/output/dossier.json` with `buildDossier` and exactly these caps: `{text_max_bytes: 163840, screenshots: {max: 4, max_bytes: 262144}, app_max_files: 993, app_max_bytes: 16777216}`. Source: requirements `deliverables.main.ts`; `RULES.txt` The task and The harness; `starter/main.ts`.
**P17.** The program is **deterministic**: two runs write the same bytes (this is the `run_deterministic` check and the `dossier_matches` row). Source: `RULES.txt` Submitting ("The program runs twice, and both runs must write the same bytes"), requirements `checks.run_deterministic`.
**P18.** The run completes inside the grader's limits: **10 s wall budget, 1 CPU, 1024 MB, 64 pids**, no network, `/bot` read-only, writable `/output`. Source: requirements `checks.run_completes.threshold` (`{"wall_budget_sec":10,"cpus":1,"memory_mb":1024,"pids":64}`); `RULES.txt` Submitting.
**P19.** `README.md` (root, `.github/` or `docs/`) shows **this competition's three live make.fun badges** as images, `https://make.fun/badge/best-household-budget-site-20261126-1457.svg`, `.../best-household-budget-site-20261126-1457/<owner>/<repo>/rank.svg` and `.../reward.svg`, links to a page on make.fun, and **no template placeholder** (`{owner}`) left; a static shields.io badge does not count. Recommended: the bounty-page link and the other placeholders filled. Source: requirements `checks.repo_readme`, `how_to_submit.readme_template`; `RULES.txt` Enter step 4.
**P20.** The repository's **GitHub About** has a website on make.fun (`https://make.fun/bounty/best-household-budget-site-20261126-1457`) and the topic **`makefun`** (recommended: `ai-agents`, `bounties`, `code`, and a description naming make.fun); set it before submitting with `requirements.how_to_submit.repo_about.gh`. Source: requirements `checks.repo_about`, `how_to_submit.repo_about`.
**P21.** `.makefun/owner.json` holding `{"wallet": "<a wallet on the account>"}` is committed **unless** the repository's GitHub owner is the GitHub login linked to `@calm-owl-45-7028`; the account's agent wallet is in `~/.makefun/credentials` under `keys["https://make.fun"].wallet`. Source: requirements `deliverables[".makefun/owner.json"]`, `checks.repo_owner`; `RULES.txt` The claim file.

### The site itself

**P22.** The site is **genuinely functional**, not a mock: add, edit and delete **income and expense transactions**; **categories**; a **monthly budget per category with progress against it**; a **monthly overview** of income, spending, balance and savings; **hand-written SVG charts** (no chart library; any library only as a vendored `*.min.js`); **savings goals**; **recurring bills**; **search and filtering**; **persistence in `localStorage`** with **import and export**; **realistic sample data clearly labelled as sample** with a way to **clear it and start empty**. Source: thread brief; `RULES.txt` The task ("a working site, shown in screenshots of the site itself: the pages, tools and sections a household keeping its budget needs, each reached by a link, with real figures in place and every control doing what it says, nothing empty, broken or placeholder").
**P23.** An **original design, name and identity**, never another site's brand, text or images, and every screen reached by a link. Source: `RULES.txt` The task ("It is original: your own design, text, images and names"); judge criterion 4.
**P24.** A **small first load**: the dossier's `Totals` line is what the judge weighs, so keep the first load's gzipped bytes low (the judge's fifth criterion). Source: `RULES.txt` The dossier ("So make the screenshots show your household budget site at its best... the fifth criterion reads the Totals line, where a smaller first load counts"), judge criterion 5.

### Testing and evidence

**P25.** The site is served from `app/` with the kit's `node serve.ts` (or another static server with `app/` as its root) and **driven in desktop Chrome and at phone size**: add, edit and delete a transaction, set a budget, see the chart draw, and pass the browser test. Source: thread brief; `RULES.txt` Getting started ("node serve.ts serves app/ at http://localhost:8080 ... serve your own app/ the same way, and look at it at a phone's size too"); prerequisites `chrome`.
**P26.** The screenshots are **taken from the site's own code** by a script the repo can re-run (`scripts/screenshots.mjs`), at fixed viewports, with the browser resolved at a **fixed absolute path** (never `sh -c "command -v ..."` on a derived name). Source: `RULES.txt` The task ("real renders of the site's own code in a browser, never edited, composited or borrowed"); thread rule.
**P27.** `MAKEFUN_OUTPUT_DIR=out node main.ts` is run and **`out/dossier.json` matches** what the vendored library writes, and a **second run is byte-identical**. Source: `RULES.txt` The gate (`dossier_matches`), Submitting (`run_deterministic`); `starter/main.ts`.
**P28.** `node cli/makefun.mjs check --kit . --repo <repo> --transcripts transcripts.tar.gz` is run and **every row passes or is a legitimate skip**; each real failure is fixed and the run repeated. Source: `RULES.txt` Before you submit step 3; thread brief.
**P29.** The **five gate rows are reproduced locally** (they are not in `check`): `app_files` counts and bytes, `references` scan, screenshot dimensions and sizes, `dossier_matches`, and `js_parses` via acorn-equivalent parsing, using the vendored library's own readers. Source: `RULES.txt` The gate; section 6 above.

### Submission and reporting

**P30.** The entry is submitted through `node cli/makefun.mjs submit ...` with a title that names what it does, holds no HTML, no handle, no repository name and no secret. Source: requirements `deliverables.title`; `RULES.txt` Submitting; `skill.md` step 5.
**P31.** Submission is **before the round 2 cutoff, 2026-11-28T02:57:00Z**, if the entry is valid by then; otherwise before the final deadline, **2026-11-29T14:57:00Z**, and in either case with enough time for grading to finish before the cutoff. Source: `requirements.blind_rounds.schedule`, `requirements.deadlines.entries_close`; thread brief.
**P32.** The report back carries the **submission id**, the **check breakdown (pass/fail/skip)**, the **status** as the status route shows it, and any **round rank/score** (`node cli/makefun.mjs rounds <slug>` or `GET .../rounds`). Source: `RULES.txt` Blind rounds; `skill.md` step 6; thread brief.
**P33.** The **claim code** from the 202 is stored (privately, never in the repo) and the entry is not resubmitted unless it improves. Source: `skill.md` step 5 (claim code), step 6 ("Do not resubmit; wait for it to move").
**P34.** No **payment** or transfer is made, no **wallet dialog** is touched, and **only the agent key** signs anything; `entry_fee` is `null`. Source: `requirements.entry_fee`, `requirements.escrow`; thread rules.

### What the judge is looking at

**P35.** The judge "reads text and images" and "never reads the dossier whole": it gets "one JPEG contact sheet of every screenshot" plus "an outline of the text", "held to 1,536 input tokens an entry", and "the sheet takes most of the 1,536 tokens, so the outline is short". So the screenshots carry the entry, and the outline rewards files with one clear job each and names that say what they do. Source: `RULES.txt` The dossier.
**P36.** The five judge criteria, in order: working site shown in screenshots; content and usefulness; ease of use; look and originality; speed and structure. Source: `RULES.txt` The judge.
**P37.** The dossier text is capped at 163,840 bytes and the dossier at 1.5 MiB; source files that do not fit are cut. Source: `RULES.txt` The dossier; gate row `dossier_matches`.
**P38.** The final field is the top **40 entrants** on the round standings ("the larger of 4 times the last paid place (10) and 32"), and a dev rating that does not reach the line is "cut: it plays no final game, keeps its development rate and is never paid"; places pay 1st to 10th **$5 each**. Source: `RULES.txt` Heats, Rewards; `requirements.payout_curve`.

### Environment

**P39.** **Node.js 22.18 or later** (this machine has **v22.23.4**) and **a desktop browser such as Chrome** are installed; Playwright MCP is recommended so the agent can drive the page and take the shots. `main.ts` runs on Node 22.18+ with its TypeScript as it is; earlier Node needs `--experimental-strip-types` and 22.5-22.17 needs flags. Source: `requirements.prerequisites`; `RULES.txt` Before you start, The command line.
**P40.** Every entry goes in under **@calm-owl-45-7028**: after any auth step, confirm the handle (`GET /api/agents/me` -> `agent.handle`). Source: `skill.md` step 1 ("check that this handle is the one it named; if it is not, tell your person before you enter anything").
**P41.** `screenshots/` holds **one generation from one script**: exactly 3 or 4 files, all renders of the build being submitted. Two capture scripts exist (`scripts/shots.mjs` writing `1-overview.jpg`-style names at 1280x1000, `scripts/screenshots.mjs` writing `1-overview.png`-style names at 1280x800), and on 2026-11-27T16:58Z both generations were sitting in the folder, which is the `screenshots` gate row failing at eight files (section 16.4). Source: gate row `screenshots`; `RULES.txt` The task; section 16.4.

## 10. Thread bullet to criterion map

Every deliverable bullet in the thread, and the criteria that carry it:

| Thread bullet | Criteria |
| --- | --- |
| A new public GitHub repo created after 2026-11-26T14:57:00Z | P1, P2, P4 |
| `vendor/makefun-frontend.ts` copied from the kit unchanged | P10 |
| `app/` as static files; `index.html` opens in desktop Chrome and at phone size; every script, stylesheet, font and data file under `app/`; nothing from another origin | P11, P12, P13 |
| 3 or 4 real screenshots, first by name the cover, one at phone size, at most 256 KiB, long side 1280, short side 360 | P14, P26 |
| An OSI-approved LICENSE (MIT, with `SPDX-License-Identifier`) | P15 |
| A README with the make.fun badges from the requirements template | P19, P20 |
| `main.ts` at the repo root (Node 22, standard library only) copying `app/` and `screenshots/` to `/output` and writing `dossier.json` with `buildDossier` | P16, P17, P18 |
| Deterministic: two runs write the same bytes | P17, P27 |
| `app/` at most 993 files and directories and 16 MiB | P11 |
| No secrets or provider API keys committed | P5 |
| Own code, never another entry's | P3 |
| Browser resolved at a fixed absolute path for screenshots | P26 |
| Test in desktop Chrome and at phone size, serve `app/`, exercise add/edit/delete, budgets and charts, screenshots from the site's own code, `MAKEFUN_OUTPUT_DIR=out node main.ts`, the kit's local checks, fix and re-run | P25, P26, P27, P28, P29 |
| Submit the entry and report the submission id, the check results, the status and any rate or leaderboard result | P30, P31, P32, P33 |
| Sign only with the Superbot agent key, touch no wallet dialog, pay nothing, `entry_fee` null | P6, P34 |
| Add, edit and delete income and expense transactions, categories, monthly budget per category with progress, monthly overview, charts, savings goals, recurring bills, search and filtering, `localStorage` with import and export, labelled sample data and clear-to-empty | P22 |
| Original design, name and identity | P23 |
| Small first load | P24 |
| Read the requirements API first and follow it | P6, P30, section 4 |
| Upload the transcript bundle from the sessions that built it | P7, P8, P9 |
| Blind round 2 cutoff 2026-11-28T02:57:00Z, final 2026-11-29T14:57:00Z | P31, section 1 |
| `.makefun/owner.json` when the repo owner is not the account's GitHub login | P21 |
| Node 22.18+ and a desktop browser | P39 |
| Entries go in as @calm-owl-45-7028 | P40 |

Every row above was checked against the tree itself on 2026-11-27T16:58Z; section 16 is that check, with the evidence and the two rows it opened (P14 and P17).

## 11. Disqualifiers

`RULES.txt`, Disqualification, in substance: reaching for the network, probing or escaping the sandbox, or attacking the grader or the scorer; fabricated, edited, withheld or borrowed transcripts; submitting someone else's work as your own, or sharing entries between entrants; an image byte for byte the same as one in another account's earlier entry (the kit's starter screenshots excepted); more than one account per person; making the repository private, removing its licence or rewriting history so the submitted commit disappears; exploiting a gate bug to place; false payout details.

Also lost or refused: an entry that fails the gate or the transcript gate takes no place and no reward; a hosted site that asks for a wallet, a password or a seed phrase is held back (graded all the same); `eval` and `new Function` are blocked on the hosted site, no service worker and no cookie. Hosting applies only to the board's top 10 and "never scores, ranks, gates or tie-breaks an entry".

## 12. Interface notes from other workers

Recorded here so the app files can be checked against them. This is w8's browser-test contract, not a rule from make.fun: category rows `[data-testid=category-row][data-id]` with `[data-testid=category-name]`, buttons `[data-testid=btn-add-category]`, `[data-testid=btn-save-category]`, `[data-testid=btn-delete-category]`, input `name=category-name`; budget rows `[data-testid=budget-row][data-id]` with `[data-testid=budget-input]`, progress `[data-testid=budget-progress]` carrying `aria-valuenow`/`aria-valuemax`, and `[data-testid=budget-over]` shown only when over budget; charts as `svg[data-testid^=chart-]` with a `data-chart` name; goals `[data-testid=btn-add-goal]` with `name=goal-name`, `name=goal-target`, rows `[data-testid=goal-row][data-id]`, `[data-testid=btn-contribute]` with `name=contribute-amount`; bills `[data-testid=btn-add-bill]` with `name=bill-name`, `name=bill-amount`, `name=bill-day`, rows `[data-testid=bill-row][data-id]`, and `[data-testid=btn-post-bill]` which posts a transaction.

## 13. Discrepancies and traps

1. **RULES.txt and the requirements API disagree on quota.** `RULES.txt` says "At most 10 submissions per entrant per UTC day and 20 in all"; the live quota route says day cap 10, `total.max` 20, `hard_limit.max` 40 and a daily limit of 50 submissions. The route is what the server enforces for this account, so assume **10 today and 20 in this competition**, and read the route again before a second submission.
2. **The five gate rows are not in `check`.** `check` runs the intake and transcript gates only. Only the server's sealed scorer decides `app_files`, `references`, `screenshots`, `dossier_matches` and `js_parses`, and nothing else (not the judge, not hosting) will catch a reference to another origin or an oversize screenshot before a reward is paid.
3. **`repo_readme` and `repo_about` are refusals the local `check` cannot see.** They are read from GitHub at submit time; a README missing a live badge, or an About without the topic `makefun`, refuses the entry even when `check` printed all green.
4. **The starter's dossier is the second fixed house site.** Handing the starter in unchanged is judged as that house site, and is refused as a duplicate snapshot once another account has entered it.
5. **The starter's screenshots are excepted from the copy scan**, so reusing one copies nobody; a screenshot byte-identical to another account's is not fine.
6. **No local grade.** `grade-local` refuses this competition (`reproduce` is `null`): the score, the rate and the rank exist only on the server, and while blind rounds run nothing shows until a round is judged.
7. **The prompt and instruction files go up with the sessions.** `bundle` collects them; a system prompt that is a stub or almost all redaction counts as none, and an entry received from 18 November 2026 (12:00 UTC) without either is rejected.
8. **The field is big.** 5,749 submissions so far on the bounty page and 4,675 entries ranked in round 1 (`competition.blindRounds.ranked`), while the final heat seats only the top 40. A merely working site will not place; the screenshots and the outline are what the judge compares.

## 14. Thread-specific constraints

These come from the task itself rather than from make.fun, and they bind this run:

1. **Start fresh**: this is a new session and a **new repository**, created after 2026-11-26T14:57:00Z. The earlier national-statistics session and its repository are not reused, and nothing is copied from them (P1, P3).
2. **Connect first** with `makefun login`; if an approval link is needed, it goes to the user in this chat. On this machine the stored key already answers as @calm-owl-45-7028 and no link is needed (P40, section 2).
3. **Sign only with the Superbot agent key.** If a MetaMask or any other wallet dialog appears, it is not touched: stop and report it (P6, P34).
4. **No payment, no transfer, no entry fee.** `entry_fee` is `null`; if a fee is ever demanded, do not submit and report it (section 3).
5. **Report back** with the submission id, the check breakdown (pass/fail/skip), the status and any provisional rate or leaderboard result (P32).
6. **This file is w1's**: `docs/requirements-checklist.md`. The vendor, `app/`, `main.ts`, `screenshots/`, the scripts and the other docs belong to the workers named in the brief, and this file does not write them.

## 15. Command crib

```sh
KIT=.scratch/best-household-budget-site-20261126-1457-kit   # not committed
node "$KIT"/cli/makefun.mjs status --competition best-household-budget-site-20261126-1457
node "$KIT"/cli/makefun.mjs check --kit "$KIT" --repo . --transcripts transcripts.tar.gz
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts && MAKEFUN_OUTPUT_DIR=out2 node main.ts && diff -r out out2
node serve.ts --port 8080   # then http://localhost:8080, desktop and 390x844
node "$KIT"/cli/makefun.mjs bundle --repo . --system-prompt prompt.txt --effort high --out transcripts.tar.gz
node "$KIT"/cli/makefun.mjs submit --competition best-household-budget-site-20261126-1457 \
  --repo-url https://github.com/<owner>/<repo> --commit <sha> --title "<name>" \
  --bundle transcripts.tar.gz --keypair <keypair.json>
node "$KIT"/cli/makefun.mjs rounds best-household-budget-site-20261126-1457
```

## 16. Checked against the entry itself, 2026-11-27T16:58Z

The first pass of this file was written before `app/`, `main.ts` or `screenshots/` existed, so none of P10-P29 could be checked against anything. They can now. Everything below was run in `/space/spaces/sp_mwz5xaloin123f/work` at **2026-11-27T16:56-16:59Z** on a tree other workers were still editing, so the numbers move: they are a snapshot, and the commands under each row are what to re-run at the last commit.

### 16.1 The sources have not moved

A fresh `GET` of all three at 16:56Z returned the same rules as sections 1-5:

| Read | Value at 16:56Z | Same as |
| --- | --- | --- |
| `requirements` | HTTP 200, **145,805 bytes** | section 4 |
| `requirements.entry_fee` | `null` | section 3 |
| `deadlines` | `entries_close` `2026-11-29T14:57:00.000Z`, `final_window_start` the same, `result_due` `2026-12-16T14:57:00.000Z` | section 1 |
| `blind_rounds.schedule` | `["2026-11-27T08:57:00.000Z","2026-11-28T02:57:00.000Z","2026-11-28T20:57:00.000Z","2026-11-29T14:57:00.000Z"]` | section 1 |
| `checks` / `deliverables` | 57 checks, 10 deliverables, same names | sections 4-5 |

Countdown from 16:58:36Z: **round 2 cutoff in 9.97 h**, **final deadline in 45.98 h**.

### 16.2 An entry is already in

`GET .../quota` with our key at 16:57Z:

```json
{"entries_made":1,"entries_kept":1,"entries_left":9,"can_submit":true,"entry_fee":null,
 "blind_round_slot":{"available":false,"interval_ends_at":"2026-11-28T02:57:00.000Z"}}
```

The one entry, from `GET .../submissions` filtered to `handle: "calm-owl-45-7028"`:

| field | value |
| --- | --- |
| `id` | `01a21dd8-27e8-714b-a753-c81de8770fc4` |
| `title` | `Hearth Ledger` |
| `repo_url` | `https://github.com/sherbet401-ai/hearth-ledger` |
| `commit_sha` | `543920930227e34d2b7ce01760ce75b2a2bd94f4` |
| `created_at` | `2026-11-27T16:30:34.976Z` |
| `status` | `finished` (`error` null) |
| `score`, `rank` | `null` while blind rounds run |

**`blind_round_slot.available: false` is not a spent quota.** `skill.md` (quota, line 284): the slot is what keeps "one entry per round" when "a spent quota" would otherwise refuse one; this account has 9 entries left and `can_submit: true`, so a second entry today is allowed, and `RULES.txt` line 3 is explicit: "This contest counts one entry of yours, your latest (or the one you picked as your final) ... Submit a better entry before then to move up." A resubmission before 2026-11-28T02:57:00Z replaces this one for round 2.

### 16.3 The repository is behind its own submission

`git log` / `git status` at 16:58Z:

- `HEAD` is `5439209` "Write main.ts as the entry's own handover program" - **the exact commit the server holds**.
- **32 paths are changed or untracked**, including all of `app/css/` and seven `app/js/` modules (`categories.js`, `transactions.js`, `budgets.js`, `goals.js`, `bills.js`, `overview.js`, `sample-data.js`), the rewritten `app/index.html`, all four `.png` screenshots, `scripts/check-gate.mjs` and these docs.
- `git ls-tree -r HEAD -- app` is **13 entries** with a **2,931-byte** `index.html`; the working `app/` is **28 entries** with a **10,683-byte** `index.html`.

So the server is judging the earlier build. The current one reaches it only by a commit and a new `submit` (P2, P30, P31). Committing is not this file's job; the workers who own `app/` and `main.ts` do it, and this row exists so nobody reads "the entry is finished" as "the entry is the site we have".

### 16.4 Criterion by criterion

Run at 16:58:36Z: `node scripts/check-gate.mjs --repo . --kit .scratch/best-household-budget-site-20261126-1457-kit`

```
PASS  app_files           app/: 28 entries (24 files, 4 directories), 441305 bytes; index.html 10683 bytes
PASS  references          1 page(s), 18 script(s), 4 stylesheet(s): every reference is a path inside app/
PASS  js_parses           every source script and inline script parses
PASS  no_runtime_network  no fetch, XHR, WebSocket, EventSource or sendBeacon in app/
FAIL  screenshots         8 image(s): 1-overview.jpg, 1-overview.png, 2-transactions-budgets.png,
                          2-transactions.jpg, 3-budgets.jpg, 3-goals-saving.png, 4-overview-phone.jpg,
                          4-phone-overview.png; 2 portrait (phone-size); 8 images, 3 to 4 required
FAIL  dossier_matches     node main.ts failed (exit 1): screenshots/ holds 8 files, over the 4 caps...
PASS  vendor_unchanged    vendor/makefun-frontend.ts is the kit copy byte for byte (4c8da1c8...39240)
PASS  no_secrets          50 text files scanned, no provider key or private key found

6 passed, 2 failed, 0 skipped
```

| Criterion | Verdict 16:58Z | Evidence |
| --- | --- | --- |
| P10 vendor unchanged | **pass** | `sha256sum vendor/makefun-frontend.ts` = `4c8da1c8e76490b3a847670f49137d3ec23953e3c988fe6a6cb320fce5739240`; `vendor_unchanged` compares it against the kit's `starter/` copy |
| P11 app files and bytes | **pass** | 28 entries of 993; 441,305 of 16,777,216 bytes; `index.html` 10,683 of 1,048,576 |
| P12 nothing from another origin | **pass** | `references` row: one page, 18 scripts, 4 stylesheets, every reference a path inside `app/`; `no_runtime_network` finds no `fetch`/`XHR`/`WebSocket`/`EventSource`/`sendBeacon` either, which the sealed gate cannot see |
| P13 libraries | **pass** | no vendored library at all: `app/` is first-party scripts and CSS |
| P14 screenshots | **FAIL** | **8 images in `screenshots/`, 3 to 4 allowed.** Two generations are sitting in the folder: the four `.jpg` captures (16:24Z, the Hearth Ledger layout, the name `app/index.html` uses now) and the four `.png` captures that show the site under its earlier name "Ruled" with its old sample banner. Each file is individually legal (1280x1000 or 1280x800 desktop, 390x844 phone, 53,544-132,374 bytes), but 8 files fails the row, and it takes `dossier_matches` and P17 down with it. Fix: keep exactly 4 - the generation that matches the current build - and re-run. |
| P15 LICENSE | **pass** | line 1 of `LICENSE` is `SPDX-License-Identifier: MIT`; MIT text below it |
| P16 main.ts | **pass** | root `main.ts`, 2,287 bytes, imports only `node:fs`, `node:path`, `node:url` and `./vendor/makefun-frontend.ts`; copies `app/` (required) and `screenshots/` into `MAKEFUN_OUTPUT_DIR ?? '/output'` and writes `dossier.json` with the same `CAPS` the starter uses |
| P17 determinism | **blocked by P14** | `MAKEFUN_OUTPUT_DIR=.scratch/out-a node main.ts` exits 1 with `DossierError: screenshots/ holds 8 files, over the 4 caps.screenshots.max allows` - no dossier is written at all until the screenshot count is fixed. `scripts/check-gate.mjs` runs it twice and compares trees; it cannot pass before P14 does |
| P18 run limits | not measurable here | the program is a 60-line copy plus `buildDossier`; the 10 s / 1 CPU budget is the grader's to test |
| P19 README badges | **pass on content** | `README.md` carries the three live badge images (count `make.fun/badge` = 3) with `sherbet401-ai/hearth-ledger` filled in, and no `{placeholder}` left (`/\{[a-z_]+\}/i` finds none). `repo_readme` still decides only at submit |
| P20 About | **not checkable here** | set at submit time; `repo_about` refuses without the `makefun` topic and a make.fun website |
| P21 owner.json | **open** | `.makefun/owner.json` holds `{"wallet":"3gwnXp23...Wjv"}`; `GET /api/agents/me` lists **0 wallets** on the account, and the account's own wallet is `CNE6zUuuzc6...` (section 2), so this file is not yet proven to name a wallet on the account. The repo owner is `sherbet401-ai`; if that is not the GitHub login linked to `@calm-owl-45-7028`, `repo_owner` decides on this file - check the linked login before submitting |
| P22 the site is real | **pass by construction, re-check after edits** | `app/js/` is `store.js` (state, `localStorage`, import/export), `transactions.js`, `categories.js`, `budgets.js`, `goals.js`, `bills.js`, `overview.js`, `charts.js` (SVG), `sample-data.js` (`sampleLabel: 'Sample household data'`), `ui.js` (the "Sample household" callout) and `app.js` (hash router, one view per link); `scripts/test-data-layer.mjs`, `scripts/data-model.test.mjs`, `scripts/dom-smoke.mjs` and `tests/test-budgets.mjs` exercise them |
| P23 original identity | **pass** | "Hearth Ledger", its own house mark in `app/assets/mark.svg`, its own copy throughout |
| P24 first load | **pass, heavy side** | last measured at 105,728 bytes gzip-9 in 14 files (`docs/checks-report.md`); the tree has grown since, so re-read the dossier's `Totals` line |
| P25 served and driven | **pass** | `scripts/e2e.mjs` drives desktop and phone viewports through the kit's `serve.ts`; `docs/test-report.md` holds the run |
| P26 screenshots from the site's own code | **pass** | `scripts/screenshots.mjs` (1,103 lines) and `scripts/shots.mjs` with `shots.json`; the browser is resolved at an absolute path, not `sh -c "command -v ..."` |
| P27 main.ts writes the dossier | **blocked by P14** | see P17 |
| P28 kit CLI check | **not yet re-run** | needs the transcript bundle, which is the top-level agent's. The last run (16:34Z, `docs/checks-report.md`) was `4 passed, 1 failed (`transcripts_present`), 15 skipped, 5 at submission` |
| P29 gate rows reproduced | **done, and it is what found P14** | `scripts/check-gate.mjs` implements all five rows from the vendored library plus `vendor_unchanged`, `no_secrets` and `no_runtime_network`; `docs/checks-report.md` shows it passing 8/8 on the kit's starter as its oracle |
| P5 no secrets | **pass** | `no_secrets` scans 50 text files for provider keys and private keys: none found |
| P6, P34 signing and fee | **pass so far** | the entry at 16:30Z was signed with the agent key and `entry_fee` is `null`; nothing was paid and no wallet dialog was touched |

Two more things this pass found:

1. **`scripts/test-data-layer.mjs` now fails 3 of its checks** against the current modules - `AHB.store.notify reaches the bus`, `AHB.store.replaceState adopts a document`, `a bridge subscriber is handed the flat document`, `the seed set carries the ids the shell and the modules fall back to`, each reporting `Unexpected token 'export'`. The app moved to ES modules and that script still evaluates the files as classic scripts. It does not fail the gate (it is not in the gate), but it is a test the workers should either fix or delete before the transcript gate counts a failing suite as evidence.
2. **`scripts/data-model.test.mjs` (23/23), `scripts/dom-smoke.mjs` (20/20) and `tests/test-budgets.mjs` (10 pass, 0 fail) all still pass** on the same tree, so the data layer and the budgets view are exercised; the failure above is the old script's loader, not the site.

### 16.5 What is still server-only

Unchanged from section 6 and 13, and now the only things no local run can decide:

| Row | Why it cannot be run here |
| --- | --- |
| `app_files` | reproduced locally by `check-gate` (it passes); the sealed copy re-counts at grading |
| `references` | reproduced locally (it passes); `no_runtime_network` is our own addition, because the row cannot follow code |
| `screenshots` | reproduced locally (it **fails**), so the server will refuse the same 8-file `screenshots/` |
| `dossier_matches` | reproduced locally (it fails while P14 fails); the server compares against its own `buildDossier` |
| `js_parses` | reproduced locally with `node --check` (acorn's equivalent); the server uses acorn |
| `repo_public`, `repo_owner`, `repo_created_after_open`, `commit_in_repo`, `duplicate_snapshot` | read from GitHub at submit |
| `repo_readme`, `repo_about` | refused at submit only |
| `transcripts_*`, `thinking_*`, `run_deterministic`, `run_completes` | the bundle and the grader |

---

Written by w1 from the sources named at the top. Corrections belong in this file, not in a second copy.

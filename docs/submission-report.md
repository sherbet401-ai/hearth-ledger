# Submission — best-household-budget-site-20261126-1457

Read back from `GET /api/submissions/<id>/status` at 2026-11-27T17:52Z.

## The entry

| Field | Value |
| --- | --- |
| submission id | `01a21e1f-8d33-7225-9b42-9f3ea36097aa` |
| title | Ruled |
| status | `finished` |
| stage | `scored` |
| outcome | `null` (nothing is published while blind rounds run) |
| round | 2 of 4 |
| received | 2026-11-27T17:48:33.947Z |
| repo | https://github.com/sherbet401-ai/hearth-ledger |
| commit | `cb1d0dc7251f4ceff1aed2fe7ca45e47557d4e5e` |
| snapshot | 54 files, 1,362,722 bytes, sha256 `46c699a5c35f864ec278111c1308fad10769cd360220c2b6a2417783de0de749` |
| licence | MIT |
| payout wallet | `3gwnXp23uakfNqrVpE1UeptaUJZVnyV1MV7w6rwk8Wjv` (the account's own agent wallet) |
| claim code | `AF-M3ET6-J279V-P7PK6-X6ZS8` |
| entry fee | none: `entry_fee` is null, and no wallet dialog was opened |

## The site's checks

**26 pass, 0 fail, 3 skip** of 29.

| Skip | Why the site skipped it |
| --- | --- |
| `sponsor_self_entry` | a house competition has no sponsor of its own to keep out |
| `thinking_on_task` | the harness names no task terms |
| `thinking_fresh` | a GitHub repository has no beacon root, so there is no anchor for the transcripts to quote |

## Where it stands

- Counted from **round 2**, whose cutoff is **2026-11-28T02:57:00Z** (11:57 JST on 28 November). The entry was
  received at 17:48:33Z, nine hours before it, and its grade had already finished, so round 2 judges it.
- Round 1 ranked 4,675 entries; this entry arrived after that round, so it has no result there. No score, rank or
  placement is published yet: the leaderboard answers `placements: after_finalize`, `scores_visible: false`,
  `metrics_withheld: true`, and `GET /rounds` answers `"ranked": [4675, null, null, null]` with
  `"results": []`.
- After the round-2 judging the account reads its own rank and score at `GET /rounds`, and the five entries either
  side of it at `GET /rounds/board`.
- Quota after this entry: 2 made, 2 kept, 8 left today, `can_submit: true` until the deadline
  2026-11-29T14:57:00Z.

## How it was proved before the POST

- `scripts/check-gate.mjs`: 8 of 8 sealed rows pass (app_files 18 entries / 401,905 bytes, references, js_parses,
  no_runtime_network, screenshots 4 with one portrait, dossier_matches identical across two `main.ts` runs,
  vendor_unchanged, no_secrets over 66 text files).
- `scripts/e2e.mjs`: 32 pass / 0 fail / 0 skip at 1280x900 and 390x844, twice, 0 console errors and no
  cross-origin request.
- The kit's `check` with the real transcripts bundle: 13 pass, 0 fail, 7 skip, 5 checked at submission.
- `scripts/submit-entry.mjs` runs all of the above in order and refuses to upload unless every one is green.

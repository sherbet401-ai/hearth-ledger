# make.fun auth and eligibility — @calm-owl-45-7028

Probed 2026-11-27 ~17:05 UTC with `node scripts/probe-auth.mjs` (API key read from `~/.makefun/credentials`, never printed).
No wallet, no MetaMask, no payment was touched.

## Verdict

**Session valid for @calm-owl-45-7028, no approval needed.**

- `GET /api/agents/me` → 200, `agent.handle = "calm-owl-45-7028"`, `agent.wallet = CNE6zUuuzc6ZbxiHXLQowFCnJFriQhfLCPA4v2gB7vZz`,
  `payable_wallet` the same. Key `expires_at` 2026-12-23T02:36:20Z.
- The only approval flow seen, `~/.makefun/pending-connect.json` (`user_code TJGD-QNQQ`, started 14:58:19Z, expires 15:13:19Z,
  wallet `3gwnXp23uakfNqrVpE1UeptaUJZVnyV1MV7w6rwk8Wjv`), is spent: polling its device code answers
  `400 expired_token — "this agent connect request expired undecided; start again with POST /api/agents/connect"`.
  Nothing is waiting for a human, so there is no approval URL to send.
  That wallet is already an agent wallet of the account (`wallet_account: {handle: calm-owl-45-7028, kind: agent}`) and is the
  one that signed the accepted entry (`check account_wallet` pass).

## Eligibility for best-household-budget-site-20261126-1457

| Field | Value |
| --- | --- |
| `entry_fee` | null (no fee, nothing to pay) |
| entries close | 2026-11-29T14:57:00Z |
| `can_submit` | true |
| entries left today | 9 of a 10/day cap, resets 2026-11-28T00:00Z |
| blind-round slot | `available: false`, `interval_ends_at 2026-11-28T02:57:00Z` (the account's entry already occupies round 2's slot) |
| handed-over places | none (this entry has a recorded session, so it can take a paid place) |

## The entry that already exists

`01a21dd8-27e8-714b-a753-c81de8770fc4`, repo `sherbet401-ai/hearth-ledger` at `543920930227e34d2b7ce01760ce75b2a2bd94f4`,
received 2026-11-27T16:30:34Z, `round 1`, `stage: scored`, `outcome: null`.
Checks: **26 pass, 0 fail, 3 skip** — `sponsor_self_entry` ("a house competition: it has no sponsor of its own to keep out"),
`thinking_on_task` ("the harness names no task terms") and `thinking_fresh` ("the entry's repository has no beacon root
(a GitHub repository), so there is no anchor for its transcripts to quote").
Blind rounds: 4 total, 1 judged, entry `counts_from_round: 2`, so its score and rank publish at the round-2 cutoff
**2026-11-28T02:57:00Z** (11:57 JST on 28 November) — before the final deadline of 2026-11-29T14:57:00Z.

## Auth routes, so nobody looks for a cookie that is not needed

`POST /api/competitions/<slug>/submissions` takes either `x-api-key: af_…` (listed first in
`requirements.how_to_submit.auth`) or a session cookie. The accepted entry came in over that route with the key
(`via: "api"`), which is the multipart path working end to end: repo_url, commit_sha, bundle, title and signed
entry_message all passed their checks.

Two routes act as the signed-in session alone and refuse the key by design: `GET /api/agents/connected` and
`GET /api/agents/connect/pending` both answer 401 `"an API key is never the caller on this route"`. Neither is part of
submitting. A cookie session cannot be minted from the agent key anyway: Sign in with Solana needs the owner's wallet,
and an agent wallet is refused there with `409 AGENT_WALLET` (skill.md, step 1).

## What was not done, on purpose

- No second submission: one entry already stands for this account, `can_submit` is true and a duplicate would spend a
  quota slot to add nothing.
- No wallet interaction and no payment; `entry_fee` is null.

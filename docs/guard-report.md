# Guard: wallet, fee and secret review

What this record answers: does entering this repository need anything but the Superbot agent key,
and does the repository carry a secret? It was written by the guard lane from the bounty's own
requirements and from the tree that is committed.

Re-verified 2026-11-27 ~17:20 UTC against the requirements API, the account's wallet list and the
working tree that the final commit is built from.

## 1. Signing: a wallet on the account, signed in-process

- `GET /api/competitions/best-household-budget-site-20261126-1457/requirements` lists
  `entry_signature` as a required form field: *"The entry message's Ed25519 signature by a wallet on
  the account ... base58; that wallet is the entry's payout wallet."*
- The kit signs it in-process: `cli/makefun.mjs` builds a signer from a keypair file and signs with
  `crypto.subtle.sign`; no browser is opened, no extension is contacted, and only the base58
  signature leaves the machine.
- `GET /api/me/wallets` for @calm-owl-45-7028 (key from `~/.makefun/credentials`, never printed)
  lists three wallets: `CNE6zUuuzc6ZbxiHXLQowFCnJFriQhfLCPA4v2gB7vZz` (linked, primary),
  `3gwnXp23uakfNqrVpE1UeptaUJZVnyV1MV7w6rwk8Wjv` (registered) and
  `8LmWPn6s2v7qma6JLwk39JwDbt1MkTT1xERpkgASfV4P` (agent).

**Sign with `/home/superbot/mf/wallet-20261127.json`** — its public key is
`3gwnXp23uakfNqrVpE1UeptaUJZVnyV1MV7w6rwk8Wjv`, which is on the account and is the wallet that
signed the entry already accepted for this bounty (`account_wallet` check pass).

Do **not** use `/home/superbot/mf/makefun-keypair.json`: its public key is
`HHcpN2Pv6GJmqbPCreCmXB8M61J5GSiLkmuJa2nJA1nS`, which `GET /api/me/wallets` does not list, so the
server answers "it is not wallet ...'s signature". Both keypair files live outside the repository
(`/home/superbot/mf/`), so neither is committed.

## 2. Fee: none

- The requirements answer carries `"entry_fee": null` (parsed from the live JSON: top-level key
  `entry_fee` = `null`), and the kit manifest carries `env_secrets: false`.
- Nothing is charged to enter, nothing is injected into the entry's runs, and the kit CLI's fee path
  (`fee pay`, `entryFeeDueReason`) is only reached where a fee is due. No payment, transfer or
  approval step is part of this entry.

## 3. Wallet dialogs: none

- `skill.md` names no browser wallet extension in the sign-in, sign, build, check or submit path, and
  the kit CLI contains no `window.ethereum`, WalletConnect or wallet-adapter code.
- Sign-in is a device-code approval (person opens a make.fun link and approves); the keypair signs the
  challenge locally. That is the only place a person acts, and for this account it is already spent
  (`docs/auth-status.md`).
- `app/` never mentions a wallet: `scripts/guard-scan.mjs` fails on `window.ethereum`,
  `ethereum.request(`, a named extension, a `.connect()` call or seed-phrase wording anywhere under
  `app/`. Current run: no `wallet:*` finding.

## 4. Secrets: none in the tree

`scripts/guard-scan.mjs` walks the files a commit would carry (`--tracked`: `git ls-files` plus
untracked non-ignored files) and fails on a provider key shape (make.fun `af_…`, OpenAI/Anthropic,
GitHub, AWS, Google, Slack, JWT, PEM), a 64-number Solana keypair, an environment file, a key or
certificate file, a credential in a URL, a wallet call under `app/`, a reference under `app/` that
points at another origin, a `fetch`/`XMLHttpRequest` in `app/` JS, and a run-scratch path
(`.scratch/`, `.kitdl/`, `out/`, `out2/`) that reached the committed tree.

Result on the candidate tree, 2026-11-27 17:2x UTC:

```
guard-scan: 47 files, 1310232 bytes
clean: no secret, no keypair, no environment file, no wallet call in app/, no external reference in app/.
```

Negative test: the same command against the old lane commit `704cf34` reports 28 `scratch-path`
findings (68,110,607 bytes of unpacked kit), so the rule catches the mistake it was added for.

`git log --all -p` over every commit matches no key shape; the only `-----BEGIN` hits are regex
source in the vendored kit CLI. `.git/config` holds the GitHub push token, but that file is not part
of any commit or of `app/`.

## 5. What was wrong in the tree, and what changed

- Lane branch `st1` committed `.scratch/`: 28 files, 68.1 MB, including `kit.tar.gz` and a second
  copy of `vendor/makefun-frontend.ts` under `.scratch/…/starter/vendor/`. Any `git add -A` merge
  would have shipped all of it. The branch tip is rewritten as `e7849d4` with `.scratch/` dropped;
  that lane now contributes only `docs/requirements-checklist.md`.
- `guard-scan.mjs` gained `--tracked` and the `scratch-path` rule, and its walk now skips
  `.scratch/` and `.kitdl/` so the default run measures the entry, not the kit download.

## 6. Before the commit that is submitted

1. `node scripts/guard-scan.mjs --tracked` prints `clean` on the final commit and exits 0.
2. `git ls-files | grep -E '^(\.scratch|\.kitdl|out|out2)/'` prints nothing.
3. `git log --all -p | grep -E 'af_[A-Za-z0-9]{64}|sk-[A-Za-z0-9]{20,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY'`
   prints nothing but vendored regex source.
4. The merged `.gitignore` keeps `.scratch/`, `out/`, `out2/` and adds `.kitdl/`.
5. The submit run passes `--keypair /home/superbot/mf/wallet-20261127.json`.

Nothing in this entry requires a wallet confirmation dialog, a payment or a fee. If a wallet dialog
ever appears during the submit, stop: this entry never asks one to.

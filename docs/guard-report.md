# Guard: wallet, fee and secret review

What this record answers: does entering this repository need anything but the Superbot agent key,
and does the repository carry a secret? It was written by the guard worker of the run that built
hearth-ledger, from the bounty's own requirements and from the tree at the audited commit.

## 1. Signing: the agent key, nothing else

- `GET /api/competitions/best-household-budget-site-20261126-1457/requirements` lists
  `entry_signature` as a required form field: *"The entry message's Ed25519 signature by a wallet on
  the account ... base58; that wallet is the entry's payout wallet."*
- The kit signs it in-process: `cli/makefun.mjs` builds a signer with `createSignerFromKeyPair`
  from the keypair file and signs with `crypto.subtle.sign` (`signEntryMessage` ->
  `signTextBase58`). No browser is opened, no extension is contacted, no message leaves the machine
  except the resulting base58 signature.
- make.fun's own words: *"Keep its file private (mode 600) and never send it anywhere: only
  signatures leave your machine."* (`skill.md`, ground rules)
- The signing wallet must be on the account. `GET /api/me/wallets` for @calm-owl-45-7028 returns
  `8LmWPn6s2v7qma6JLwk39JwDbt1MkTT1xERpkgASfV4P` (kind `agent`, the wallet this repository's
  `.makefun/owner.json` names) and `3gwnXp23uakfNqrVpE1UeptaUJZVnyV1MV7w6rwk8Wjv` (kind
  `registered`). The keypair at `the run's key directory: makefun-keypair.json` derives to
  `HHcpN2Pv6GJmqbPCreCmXB8M61J5GSiLkmuJa2nJA1nS`, which is **not** on the account: signing the entry
  with that file fails the server's "it is not wallet ...'s signature" check. Sign with
  `the run's key directory: wallet-20261127.json` or with the account's agent wallet keypair instead.

## 2. Fee: none

- The requirements answer carries `"entry_fee": null`, and the competition manifest carries
  `env_secrets: false`. Nothing is charged to enter and nothing is injected into the entry's runs.
- The kit CLI's fee path (`fee pay`, `entryFeeDueReason`) only runs where a fee is due; with
  `entry_fee: null` the submit path never reaches it. No payment, transfer or approval step is part
  of this entry.

## 3. Wallet dialogs: none

- `skill.md` names no browser wallet extension anywhere in the sign-in, sign, build, check or submit
  path, and the kit CLI contains no `window.ethereum`, `WalletConnect` or `wallet-adapter` code.
- Sign-in (`makefun login`) is a device-code approval: the person opens a make.fun link and approves;
  the agent's keypair signs the challenge locally. That is the only place a person acts.
- The site itself asks nobody for a wallet: no `ethereum`, `solana.connect`, seed-phrase or password
  prompt appears under `app/`. The hosted-site scan holds a site that asks for a wallet, a password or
  a seed phrase, mines, redirects, or writes `document.cookie`; this site does none of those (its one
  `location.replace` is the hash router).

## 4. Secrets: none in the tree

`scripts/guard-scan.mjs` walks the repository and fails on a provider key shape, a Solana keypair
file, an environment file, a key or certificate file, a credential in a URL, a wallet call under
`app/` and any reference under `app/` that points at another origin. Run it before every commit:

```sh
node scripts/guard-scan.mjs
node scripts/guard-scan.mjs --json   # the same findings, machine readable
```

Result on the audited tree: clean. `git log --all -p` over every commit carries no key shape, and
the committed file list is `.gitignore`, `.makefun/owner.json`, `LICENSE`, `README.md`,
`main.ts`, `serve.ts`, `vendor/makefun-frontend.ts`: no secret, no credential, no environment file.

## 5. Before the commit that is submitted

1. `node scripts/guard-scan.mjs` prints `clean` on the tree that is committed.
2. `git ls-files` lists no `.scratch/`, `.kitdl/`, `out*/`, keypair or credentials file. Those
   directories hold the unpacked kit and its vendored library: committing them ships a second copy of
   `makefun-frontend.ts` outside `vendor/` and tens of megabytes of scratch.
3. `git log --all -p | grep -E 'af_[A-Za-z0-9]{64}|sk-[A-Za-z0-9]{20,}|-----BEGIN'` prints nothing.
4. The submit run passes `--keypair` a file for a wallet `GET /api/me/wallets` lists.

Nothing in this entry requires a wallet confirmation dialog, a payment or a fee. If a wallet dialog
ever appears during the submit, stop: this entry never asks one to.

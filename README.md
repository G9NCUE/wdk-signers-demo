# wdk-signers-demo

One wallet, seven ways to hold the key. A Vite app on the [Tether WDK](https://github.com/tetherto/wdk-wallet-evm)
where a single `WalletManagerEvm` runs on one `ISigner` at a time: a seed phrase, a Ledger, MetaMask,
Turnkey, Dfns, Openfort or Fireblocks. Pick a signer among the cards beside the phone (each says in plain words who holds the key, who it is for, and with a dot whether its provider answered when the page loaded; a button has each one sign a test message), the phone shows its accounts, balances and
history on Arbitrum One (or Sepolia behind the testnet toggle); sign a message, sign a transaction offline, or send ETH or USDT0
(gasless, the fee paid in USDT0) to another account the demo controls. Next to the phone, the code behind the wallet highlights the one line where the signer is chosen, and a banner in the phone marks each switch; a log, folded until asked for, tells every call in a plain sentence and keeps the bytes behind it. On a small screen the phone mock drops its frame and the signers become a strip to swipe. A second page, **Shared approval** (the multisig, marked advanced), puts the same signers behind a Safe 2-of-3 and shows a transaction proposed, approved and
executed by three different owners.

![The demo: the signer cards, the phone on the seed signer, the code behind it and the log](docs/demo.png)

## Signers

| Signer | Key custody | Runs in | Package | Live check |
|---|---|---|---|---|
| Seed phrase | `VITE_DEMO_SEED_PHRASE` in `.env`, else a throwaway per browser origin | browser | `@tetherto/wdk-wallet-evm/signers` | yes |
| Ledger | the device, WebHID | browser | [wdk-signer-ledger-evm](https://github.com/G9NCUE/wdk-signer-ledger-evm) | offline tests, device pending; signs EIP-7702 authorizations with the Ethereum kit 1.18 |
| MetaMask | the extension, EIP-1193 | browser | [wdk-signer-eip1193-evm](https://github.com/G9NCUE/wdk-signer-eip1193-evm) | connected, see limits |
| Turnkey | Turnkey HD wallet, policies | service | [wdk-signer-turnkey-evm](https://github.com/G9NCUE/wdk-signer-turnkey-evm) | yes on Sepolia (2026-09-10); free-plan signing quota exhausted since |
| Dfns | Dfns MPC, one wallet per network on a derived key | service | [wdk-signer-dfns-evm](https://github.com/G9NCUE/wdk-signer-dfns-evm) | yes, both networks, gasless USDT0 on Arbitrum |
| Openfort | Openfort TEE backend wallet | service | [wdk-signer-openfort-evm](https://github.com/G9NCUE/wdk-signer-openfort-evm) | yes, both networks, gasless USDT0 on Arbitrum |
| Fireblocks | Fireblocks MPC vault account | service | [wdk-signer-fireblocks-evm](https://github.com/G9NCUE/wdk-signer-fireblocks-evm) | yes, sandbox, Sepolia only |

## Networks

The demo runs on **Arbitrum One** by default. A discreet **Testnet** toggle in the top bar switches
to **Sepolia** and back; the choice is remembered per browser. The network pill on the balance card
shows the current network and lists the networks of the current mode. On a switch the signer stays,
the wallet is rebuilt on the other chain, balances and history follow. On Arbitrum the card also shows the **USDT0** balance, the send sheet offers ETH or
USDT0, and a USDT0 send defaults to **gasless**: the WDK's `wdk-wallet-evm-7702-gasless` module wraps
the account, delegates it with an EIP-7702 authorization and sends a user operation through Candide's
public bundler, gas paid in USDT0 by the paymaster. That works with every signer that signs an
authorization, so all of them except MetaMask. Dfns gets one wallet per network on the same derived
key (same address on both chains); Fireblocks stays on Sepolia because its sandbox refuses mainnet
assets, and is greyed out on Arbitrum. `src/lib/networks.js` holds the network table,
`src/lib/support.js` says which signer runs where.

Derivable signers (seed, Ledger, Turnkey, Dfns) show accounts 0 to 2 at `m/44'/60'/0'/0/i`.
Single-key signers (MetaMask, Openfort, Fireblocks) are registered by name with `wallet.addSigner()`
and show one account. Every package implements the `ISignerEvm` contract of `wdk-wallet-evm`
1.0.0-beta.18 by shape, with offline tests through the real `WalletManagerEvm`, and none is on npm.

**MetaMask is kept as the illustration of a boundary.** An injected wallet signs messages and typed
data but never returns a signed transaction: it only knows `eth_sendTransaction`, where it signs and
broadcasts itself. So "Sign tx" is greyed out for it and "Send" goes through the wallet's own path,
outside the WDK's sign-then-broadcast. Fee control, the failover provider and EIP-7702 do not apply.

## Multisig

The **Shared approval** tab (top bar) drives a [Safe](https://safe.global) 2-of-3 through the WDK's
`wdk-protocol-multisig-safe` module, with the owners taken from the same signer catalogue. A
**Configuration** dropdown switches between two Safes, to show that only the owners change:

| Configuration | Owners | What it shows |
|---|---|---|
| Seed only | seed #0, #1, #2 | the plain 2-of-3 on one key source |
| Multi-signer | seed #0, Turnkey #0, Openfort | three custody models on one Safe: a page key, an HD wallet key behind an API, a TEE wallet behind an API |

One thing the page makes visible: Candide's token paymaster signs a sponsorship valid for **three
minutes**, and the owners' signatures cover it (`paymasterAndData` is in the SafeOp). A proposal
approved later than that is refused by the bundler ("already expired") and can only be proposed
again; the page shows the countdown, marks such proposals expired and offers to re-propose. A
multisig that gathers signatures over days needs the Safe to pay its own gas (`useNativeCoins`) or a
paymaster that does not sign with a deadline.

The page is laid out the way Safe{Wallet} tells a multisig transaction. The Safe sits on top
(address, deployed or not, USDT0 and ETH balances). The three signers come next, each with its custody
badge: clicking one makes the page **act as** it, the equivalent of connecting a wallet. Transactions
are a **Queue** and a **History**; a row carries its nonce, what it sends, "1 out of 2", a status
(Needs confirmation, Awaiting execution, Executed, Expired) and one button for the signer acted as:
"Confirm as Turnkey #0", "Execute as Openfort", or a disabled "Signed". An open row shows what the
transaction does on the left (recipient, nonce, SafeOp hash, paymaster, sponsorship countdown, raw user
operation) and who signed on the right, every owner listed, with what its provider received (EIP-712
typed data for Turnkey, a 32-byte digest for Openfort, the local key for the seed). The Safe's on-chain
movements sit beside, above the log. The Safe pays its gas in USDT0 through Candide's token paymaster
(EntryPoint v0.6): no ETH anywhere, and the deployment rides in the first executed operation. Arbitrum
One only. A transfer is USDT0 only, to one of the owners or to any address; the Safe is the sender, the
initiator is the owner who signs first.

![The Multisig page: the Seed-only Safe, its signers, the history with an open transaction, the on-chain movements beside](docs/multisig.png)

Behind it: `src/lib/safe/owner-account.js` puts any `WalletAccountEvm`, hence any `ISigner`, in the
module's owner seat (the module's constructor only takes a seed, see Findings);
`src/lib/safe/remote-coordinator.js` is the module's `IMultisigCoordinator` over the local service,
which keeps one Safe and its proposals per network and configuration in `.safe/<network>.<config>.json`
(gitignored), recovers each owner from its signature and needs no key; there is no Safe Transaction
Service. `SAFE_DIR` moves the directory. Setting a Safe up sends nothing: pick owners (any seed
account, account 0 of the others, Ledger and MetaMask once connected), a threshold, an optional salt
to reproduce a known Safe, and the counterfactual address is computed in the page.

## How it is built

```
browser  ─ WalletManagerEvm ─ ISigner ──┬─ SeedSignerEvm            (key in the page)
                                        ├─ LedgerSignerEvm          (WebHID, key on the device)
                                        ├─ Eip1193SignerEvm         (window.ethereum)
                                        └─ RemoteSignerEvm ── HTTP ──┐
                                                                     │
service  127.0.0.1:8787, Hono, keys in .env ─────────────────────────┴─ Turnkey / Dfns / Openfort / Fireblocks
```

API keys never reach the browser. The service holds one root signer per provider and answers the
`ISigner` calls of a `RemoteSignerEvm` (`derive`, `address`, `sign`, `signTransaction`,
`signTypedData`, `signAuthorization`) with addresses and signatures only. It also serves the history,
merged from Blockscout (native ETH, no key) and the WDK indexer (USDT transfers, key optional), since
the WDK indexer has no native-coin history.

```
src/
  App.jsx                        the two tabs, the headline, the signer cards, the phone, the code behind it, the send sheet
  signers/custody.js             each signer in plain words: custody model, where the key lives, its line of code
  pages/Multisig.jsx             the Safe page: configuration, owners, flow, proposals, sheets
  components/Log.jsx             the developer log, shared by both pages
  signers/catalog.js             the seven signers, browser ones built in place
  signers/remote-signer-evm.js   ISigner whose calls go to the service
  lib/wallet.js                  WalletManagerEvm per signer, accounts, balances, the three actions, the 7702 gasless route
  lib/networks.js                Sepolia and Arbitrum: RPC, explorer, history sources, tokens, gasless and Safe config
  lib/recipients.js              the other demo accounts, as send targets
  lib/safe/                      owner shim, configs, module config and address prediction, remote and local coordinators, balances
server/
  registry.js                    one root signer per provider, built from .env
  app.js                         the routes; index.js is the local listener, api/index.js the Vercel Function
  safe.js                        the Safe routes: one Safe per network and configuration, proposals, confirmations, executions
  safe/store.js                  the JSON file behind each Safe; safe/blob-store.js the same document in Vercel Blob
  gate.js                        the passcode session of a deployment, used by middleware.js and the service
  safe-spike.mjs                 the first end-to-end run of the Safe from Node (seed, Dfns, Openfort), the page's first Multi-signer; still runs when Dfns is configured
  history.js                     Blockscout and WDK indexer, merged
  probe.js                       every signer call from Node, through the real WalletManagerEvm
  setup-openfort.mjs             one-time: creates the Openfort backend wallet, prints the .env line
  setup-fireblocks.mjs           one-time: creates the vault account and its Sepolia asset, prints the .env line
api/index.js                     the service as one Vercel Function
middleware.js                    Vercel Routing Middleware: the passcode gate in front of everything
vercel.json                      /api/* to the function
tests/                           see Tests
```

## Run

```
git clone https://github.com/G9NCUE/wdk-signers-demo
cd wdk-signers-demo && npm install
cp .env.example .env      # fill the providers you have, the others show as unavailable
npm run dev               # web on http://localhost:5173, service on 127.0.0.1:8787
```

The six signer packages come from their GitHub repositories, pinned to a commit in `package.json`. To work on one of them alongside the demo, clone it next to this folder and `npm link` it; the shims in `vite.config.js` are pinned so a linked package still finds them.

Requirements: Node 22 or later, Chrome or Edge for Ledger (WebHID) and MetaMask. The default network is
Arbitrum One with real USDT0, so the sends need a little USDT0 on the demo seed (cents are enough, the fee
is paid in USDT0); on Sepolia, some ETH from any faucet.

### Providers

| Provider | Variables | Where they come from |
|---|---|---|
| Turnkey | `TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`, `TURNKEY_API_PRIVATE_KEY`, `TURNKEY_WALLET_ID` | app.turnkey.com, an API key and an HD wallet |
| Dfns | `DFNS_AUTH_TOKEN`, `DFNS_CRED_ID`, `DFNS_PRIVATE_KEY_FILE` (or `DFNS_PRIVATE_KEY`), `DFNS_MASTER_KEY_ID` | app.dfns.io, a service account with a P-256 key and a master key |
| Openfort | `OPENFORT_SECRET_KEY`, `OPENFORT_WALLET_SECRET`, `OPENFORT_ACCOUNT_ID` | dashboard.openfort.io, then `npx @openfort/cli backend-wallet setup`, then `node --env-file=.env server/setup-openfort.mjs` |
| Fireblocks | `FIREBLOCKS_API_KEY`, `FIREBLOCKS_SECRET_KEY_FILE`, `FIREBLOCKS_VAULT_ACCOUNT_ID` | a sandbox workspace; an API user with the Signer role from Developer Center → API Users (let the console generate the key pair and download the private key, or upload a CSR); then `node --env-file=.env server/setup-fireblocks.mjs` for the vault account and its `ETH_TEST5` address |
| WDK indexer | `WDK_INDEXER_API_KEY` | wdk-api.tether.io/register, free, for the USDT half of the history |

`.env.example` lists everything, including the optional endpoints. `.env` is gitignored, keep it
mode 600.

## Deploy on Vercel

The same app runs as a Vercel project: the page is the Vite build, the service is one Vercel Function (`api/index.js`) behind `/api/*`. Three things change from the local setup.

- **A passcode in front of everything.** The service signs with real keys on Arbitrum One and the page bundle carries the demo seed, so `middleware.js` serves a passcode page until the visitor has given `DEMO_PASSCODE`, then keeps them signed in for 30 days with a cookie. The bundle, the service and every other path are gated; only the fonts, the logo and the icons of the passcode page are not. The service checks the session again on its own routes. Changing `DEMO_PASSCODE` signs everybody out. Use a long one (four or five random words): it is the only lock on the keys.
- **The Safe lives in Vercel Blob.** Each Safe and its proposals are one private blob, `safe/<network>.<config>.json`, read without cache and written conditionally on its ETag, so owners confirming at the same time on different instances keep every signature. Connect a Blob store to the project, which sets `BLOB_READ_WRITE_TOKEN`.
- **Keys inline.** A function has no key files: set `DFNS_PRIVATE_KEY` and `FIREBLOCKS_SECRET_KEY` to the PEM itself (multi-line, or on one line with `\n`) instead of the `_FILE` variables.

Environment variables of the project, Production and Preview:

| Variable | Why |
|---|---|
| `DEMO_PASSCODE` | the gate; without it the deployment is open to anyone with the URL |
| `VITE_DEMO_SEED_PHRASE` | one seed for every presenter, read at build time; without it each browser makes its own empty seed, and the "Seed only" Safe belongs to whoever created it. A dedicated seed holding small amounts |
| provider variables | as in `.env.example`, with the PEMs inline |
| `WDK_INDEXER_API_KEY` | optional, the USDT half of the history |
| `HIDDEN_SIGNERS` | optional, providers left out of the page, comma-separated ids; `dfns,fireblocks` on the team deployment for now, since neither has working keys there |
| `BLOB_READ_WRITE_TOKEN` | set by connecting the Blob store |

`VITE_` variables are baked into the bundle at build time: redeploy after changing one. Vercel refuses the Sensitive type for a `VITE_` variable, so `VITE_DEMO_SEED_PHRASE` is a plain one; the passcode is what keeps the bundle that carries it private.

The project is connected to this repository: a push to `main` deploys production, any other branch a preview (on Hobby, previews open to the project owner only). `vercel.json` also ships the Linux binaries of `sodium-native` (and of the two `bare-*` addons the Safe module pulls in) with the function, since they are loaded by a computed path the file tracer does not follow; without them the function exits at its first request.

## Tests

Three layers, nothing is ever broadcast:

```
npm test              # offline: bigint JSON, the HTTP signer protocol through the real WalletManagerEvm
                      # on the WDK's own signers, the history merge on stubbed replies, dispose ownership,
                      # the Safe service (two configurations, owners recovered from signatures, execution
                      # recorded), the owner shim on a remote account, and what Vercel changes: the
                      # passcode gate, a derived path on a fresh instance, racing writes to the Blob store
npm run test:live     # every provider configured in .env, on every network it supports, service
                      # in-process: balances (ETH and USDT0), a transaction populated from the chain and
                      # signed, message, typed data, and on Arbitrum a gasless quote when the account holds
                      # USDT0; unconfigured providers skip, a provider quota skips with the reason;
                      # LIVE_NETWORKS=arbitrum narrows it
npm run test:browser  # the phone in Chrome (Playwright, `chrome` channel) with `npm run dev` up:
                      # picker, accounts, balances, history, sign message, sign tx, the send sheet
                      # cancelled, the switch to Arbitrum and back; DEMO_SIGNER=Openfort picks another signer;
                      # and the Multisig page: tab, configurations, acting as a signer, queue and history,
                      # an open transaction, setup sheet cancelled
```

Ledger and MetaMask need a device or an extension in a headed browser and stay manual.
`node server/probe.js [id]` runs the four signatures of a remote signer from the terminal with timings.

## Findings, filed upstream

Building this surfaced a few things in the WDK. The ones that matter are filed; the demo carries a
workaround for each until they move.

| Finding | Workaround here | Issue |
|---|---|---|
| The Safe module only takes a seed as owner, although it only needs an account | `src/lib/safe/owner-account.js` swaps the owner | [multisig-safe #25](https://github.com/tetherto/wdk-protocol-multisig-safe/issues/25) |
| A Safe proposal dies once the paymaster's sponsorship expires, three minutes with Candide, because the owners' signatures cover it | countdown, `expired` status, re-propose | [multisig-safe #26](https://github.com/tetherto/wdk-protocol-multisig-safe/issues/26) |
| The 7702 module's typed data carries BigInt values, which a signer behind an API has to make JSON-safe | done in the Dfns and Ledger packages | [7702-gasless #42](https://github.com/tetherto/wdk-wallet-evm-7702-gasless/issues/42) |
| The 7702 module pins `wdk-wallet-evm` beta.17 and checks `instanceof`, so a beta.18 account is not recognised | npm `overrides` in `package.json` | [7702-gasless #43](https://github.com/tetherto/wdk-wallet-evm-7702-gasless/issues/43) |
| Candide's public Arbitrum bundler rejected EntryPoint v0.8 sends (a bundler bug, fixed by Candide the same day) | none any more, the demo is back on the module's default v0.8 | [7702-gasless #44](https://github.com/tetherto/wdk-wallet-evm-7702-gasless/issues/44), closed |
| `WalletManager.dispose()` skips accounts without a private key, so an external signer's accounts keep signing | a lifecycle shared by a root signer and its children | [wdk-wallet #73](https://github.com/tetherto/wdk-wallet/issues/73) |

Two more, not filed, that shape the demo: `account.signTransaction()` hands the request to the
signer unpopulated (Turnkey refuses it, the seed signs it with chain id 0), so the demo populates
nonce, fees and chain first; and `wdk-wallet-evm-erc-4337` reads the seed's private key, so gasless
here goes through `wdk-wallet-evm-7702-gasless`, which wraps any account.

## Design

Same tokens, type and components as [wdk-atlas](https://github.com/G9NCUE/wdk-atlas): dark ground,
orange accent, Inter, Space Grotesk and Inconsolata self-hosted under `public/assets/fonts/` (SIL Open
Font License, see the LICENSE.md there), 10 px cards on 1 px lines, mono uppercase eyebrows.

## Status

A prototype for the WDK "Abstract signer" work. It runs on Arbitrum One by default with real USDT0,
so the demo seed (from `.env`, or generated per browser origin) is a hot key held by the page: keep small
amounts on it, and note that a `VITE_` variable is shipped to the browser bundle. It tests a contract,
it does not custody funds. Apache-2.0.

On Vercel, the passcode is the one lock on the provider keys and the demo seed: share it only with the people who present the demo.

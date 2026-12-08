// What each signer means to somebody who is not a developer: the custody model in two or three
// words, who typically picks it, where the key lives in one sentence, and the one line of code that
// names the provider.
// Keyed by signer id; a signer the table does not know falls back to its technical `kind`.
const CUSTODY = {
  seed: {
    model: 'Self-custody',
    for: 'Consumer apps',
    lives: 'The key comes from a seed phrase held in this browser.',
    code: 'new SeedSignerEvm(seedPhrase)'
  },
  ledger: {
    model: 'Hardware wallet',
    for: 'Cold storage, power users',
    lives: 'The key never leaves the Ledger device, which approves each signature.',
    code: 'new LedgerSignerEvm({ dmk })'
  },
  metamask: {
    model: 'Browser wallet',
    for: 'Users who bring their own wallet',
    lives: 'The key stays in the user\'s own wallet extension.',
    code: 'new Eip1193SignerEvm({ provider })'
  },
  turnkey: {
    model: 'Key management API',
    for: 'Fintechs, embedded wallets',
    lives: 'The key lives in Turnkey\'s secure enclaves; policies decide what it may sign.',
    code: 'new TurnkeySignerEvm({ client, walletId })'
  },
  dfns: {
    model: 'MPC custody',
    for: 'Institutions, fintechs',
    lives: 'The key is split across Dfns\' MPC network; no single party ever holds it.',
    code: 'new DfnsSignerEvm({ client, masterKeyId })'
  },
  openfort: {
    model: 'Secure enclave (TEE)',
    for: 'Embedded wallets in apps and games',
    lives: 'The key lives in an Openfort enclave, reached through an API.',
    code: 'new OpenfortSignerEvm({ backend, accountId })'
  },
  fireblocks: {
    model: 'Institutional MPC',
    for: 'Institutions, treasuries',
    lives: 'The key is split across a Fireblocks MPC vault, under workspace policies.',
    code: 'new FireblocksSignerEvm({ client, vaultAccountId })'
  }
}

export const custodyOf = (signer) => CUSTODY[signer.id] ?? { model: signer.label, for: null, lives: signer.kind, code: 'new YourSignerEvm(…)' }

// The wallet code around a signer, as the demo runs it (src/lib/wallet.js): `setup` is where the
// provider is named, `app` is what the application calls, the same for every signer.
export function snippetOf (signer) {
  const { code } = custodyOf(signer)
  const setup = signer.isDerivable === false
    ? [
        { text: `const signer = ${code}`, changes: true },
        { text: `wallet.addSigner('${signer.id}', signer)` },
        { text: `const account = await wallet.getAccount('${signer.id}')` }
      ]
    : [
        { text: `const signer = ${code}`, changes: true },
        { text: 'const wallet = new WalletManagerEvm(signer, config)' },
        { text: 'const account = await wallet.getAccount(0)' }
      ]
  const app = [
    'await account.getBalance()',
    'await account.sign(message)',
    'await account.sendTransaction({ to, value })'
  ]
  return { setup, app }
}

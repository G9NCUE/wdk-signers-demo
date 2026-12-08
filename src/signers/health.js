// Is a signer safe to click in front of a room? When the page loads, each provider behind the
// service resolves its account through the same wallet path the page uses: that proves its
// credentials without spending a signature, which some providers count against a quota. On demand
// (the button above the cards) each one also signs a test message, which is the full proof. A dead
// provider shows as a red dot on its card instead of a failure on stage. A verdict is kept ten
// minutes per tab. Signers that prompt (Ledger, MetaMask) are not tried.
import { ACTIONS, createWallet, loadAccounts } from '../lib/wallet.js'

const KEY = 'wdk-signers-demo.health'
const TTL = 10 * 60 * 1000

function stored () { try { return JSON.parse(sessionStorage.getItem(KEY)) ?? {} } catch { return {} } }
function store (key, verdict) { try { sessionStorage.setItem(KEY, JSON.stringify({ ...stored(), [key]: verdict })) } catch {} }

// 'local' for the seed, 'asks' for a signer that prompts, null for one that is to be tried
export function knownHealth (signer) {
  if (signer.where !== 'service') return { state: signer.prompts ? 'asks' : 'local' }
  return null
}

// { state: 'ready' | 'failing', signed, reason? }. `sign` asks for the test signature, and never
// settles for a kept verdict. Two callers asking the same thing at once share one attempt.
const running = new Map()
export function checkSigner (signer, network, { sign = false } = {}) {
  const key = `${signer.id}:${network.id}`
  const kept = stored()[key]
  if (!sign && kept && Date.now() - kept.at < TTL) return Promise.resolve(kept)
  const run = `${key}:${sign}`
  if (!running.has(run)) running.set(run, attempt(signer, network, key, sign).finally(() => running.delete(run)))
  return running.get(run)
}

async function attempt (signer, network, key, sign) {
  let handle
  let verdict
  try {
    handle = createWallet(await signer.build(network), network.id)
    const [first] = await loadAccounts(handle, 1)
    const result = sign ? await ACTIONS.signMessage(first.account) : { ok: true }
    verdict = result.ok ? { state: 'ready', signed: sign } : { state: 'failing', signed: sign, reason: result.text }
  } catch (e) {
    verdict = { state: 'failing', signed: sign, reason: e.message }
  } finally {
    handle?.wallet.dispose()
  }
  verdict.at = Date.now()
  store(key, verdict)
  return verdict
}

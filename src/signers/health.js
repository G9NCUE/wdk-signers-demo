// Is a signer safe to click in front of a room? Before a demo, each provider behind the service
// signs one message through the same wallet path the page uses, so a dead key shows as a red dot on
// its card instead of a failed signature on stage. A verdict is kept ten minutes per tab: a reload
// does not spend a provider's quota again. Signers that prompt (Ledger, MetaMask) are not tried.
import { ACTIONS, createWallet, loadAccounts } from '../lib/wallet.js'

const KEY = 'wdk-signers-demo.health'
const TTL = 10 * 60 * 1000

function stored () { try { return JSON.parse(sessionStorage.getItem(KEY)) ?? {} } catch { return {} } }
function store (key, verdict) { try { sessionStorage.setItem(KEY, JSON.stringify({ ...stored(), [key]: verdict })) } catch {} }

// 'ready' for the seed, 'asks' for a signer that prompts, null for one that is to be tried
export function knownHealth (signer) {
  if (signer.where !== 'service') return { state: signer.prompts ? 'asks' : 'ready' }
  return null
}

// { state: 'ready' | 'failing', reason? }; `fresh` skips the kept verdict. Two callers asking at
// once share one signature.
const running = new Map()
export function checkSigner (signer, network, { fresh = false } = {}) {
  const key = `${signer.id}:${network.id}`
  const kept = stored()[key]
  if (!fresh && kept && Date.now() - kept.at < TTL) return Promise.resolve(kept)
  if (!running.has(key)) running.set(key, sign(signer, network, key).finally(() => running.delete(key)))
  return running.get(key)
}

async function sign (signer, network, key) {
  let handle
  let verdict
  try {
    handle = createWallet(await signer.build(network), network.id)
    const [first] = await loadAccounts(handle, 1)
    const result = await ACTIONS.signMessage(first.account)
    verdict = result.ok ? { state: 'ready' } : { state: 'failing', reason: result.text }
  } catch (e) {
    verdict = { state: 'failing', reason: e.message }
  } finally {
    handle?.wallet.dispose()
  }
  verdict.at = Date.now()
  store(key, verdict)
  return verdict
}

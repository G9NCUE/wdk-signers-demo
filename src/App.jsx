import { useCallback, useEffect, useRef, useState } from 'react'
import { BROWSER_SIGNERS, loadRemoteSigners } from './signers/catalog.js'
import { custodyOf, snippetOf } from './signers/custody.js'
import { checkSigner, knownHealth } from './signers/health.js'
import { ACTIONS, balanceOf, createWallet, loadAccounts, loadHistory, parseEther, parseUnits, shortAddress, shortBalance, tokenBalancesOf } from './lib/wallet.js'
import { recipients, remember } from './lib/recipients.js'
import { DEFAULT_NETWORK, DEFAULT_TESTNET, NETWORKS, networkOf, networksFor } from './lib/networks.js'
import { errorDetails } from './lib/ui.js'
import Log from './components/Log.jsx'
import HistoryList from './components/HistoryList.jsx'
import Multisig from './pages/Multisig.jsx'

const TESTNET_KEY = 'wdk-signers-demo.testnet'
function storedTestnet () { try { return localStorage.getItem(TESTNET_KEY) === '1' } catch { return false } }

// the two pages, as tabs in the top bar; the hash keeps the page across reloads. The multisig page
// is the advanced one: its tab is quieter, says so, and is named after what it does for a business
const PAGES = [
  { id: 'wallet', hash: '#wallet', label: 'WDK Signers', short: 'Signers', subtitle: (net, count) => <>One wallet, {(COUNT[count] ?? String(count)).toLowerCase()} ways to hold the key, no app code changes. On {net.label}.</> },
  { id: 'multisig', hash: '#multisig', label: 'WDK Shared approval', short: 'Shared approval', brief: 'Approvals', advanced: true, subtitle: (net) => <>A payment leaves only when 2 of 3 key holders approve. On {net.label}.</> }
]
// the number of signers on offer, in words for the headline
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
// what the dot on a signer's card says
const HEALTH = { local: 'ready, the key is in this browser', ready: 'provider reachable', signed: 'signed a test message', checking: 'checking…', failing: 'not responding', asks: 'asks for approval when selected' }
const healthLabel = (h) => HEALTH[h.state === 'ready' && h.signed ? 'signed' : h.state]
// a provider's error can run to a paragraph; the card keeps its first sentence, the tooltip the rest
const brief = (text = '') => { const first = text.split(/(?<=\.)\s/)[0]; return first.length > 110 ? first.slice(0, 107) + '…' : first }
const pageFromHash = () => PAGES.find(p => p.hash === window.location.hash)?.id ?? 'wallet'


const ACTION_LIST = [
  { name: 'signMessage', label: 'Sign message', icon: '✎' },
  { name: 'signTransaction', label: 'Sign tx', icon: '⎘' },
  { name: 'send', label: 'Send', icon: '↑' }
]
const DEFAULT_AMOUNT = '0.0005'

// "Seed phrase #1", or just the signer's name for a single-key signer
const targetLabel = (group, account) => account.index !== undefined ? `${group.label} #${account.index}` : group.label

export default function App () {
  const [signers, setSigners] = useState(BROWSER_SIGNERS)
  const [serviceError, setServiceError] = useState(null)
  const [selected, setSelected] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [current, setCurrent] = useState(0)
  const [phase, setPhase] = useState('idle') // idle | connecting | ready | error
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [log, setLog] = useState([])
  const [devOpen, setDevOpen] = useState(false) // the log is a developer's view, asked for with the toggle
  const [expanded, setExpanded] = useState(() => new Set())
  const [copied, setCopied] = useState(false)
  const [history, setHistory] = useState(null)
  const [historyTick, setHistoryTick] = useState(0)
  const [send, setSend] = useState(null) // { targets, loading, to, toLabel, amount, asset, gasless }
  const [testnet, setTestnet] = useState(storedTestnet)
  const [networkId, setNetworkId] = useState(() => (storedTestnet() ? DEFAULT_TESTNET : DEFAULT_NETWORK))
  const [netSheet, setNetSheet] = useState(false)
  const [view, setView] = useState(pageFromHash)
  const [health, setHealth] = useState({}) // signer id -> { state: checking | ready | failing, reason }
  const [switched, setSwitched] = useState(null) // the signer just switched to, shown a few seconds
  const net = networkOf(networkId)
  const walletRef = useRef(null)
  const nextId = useRef(0)
  // bumped on every signer or network switch: a refresh scheduled for an earlier selection must not
  // write its accounts back under the new signer's name (they are disposed by then)
  const generation = useRef(0)
  const selectedId = useRef(null)

  useEffect(() => {
    loadRemoteSigners()
      .then(remote => setSigners([...BROWSER_SIGNERS, ...remote]))
      .catch(e => setServiceError(e.message))
  }, [])

  useEffect(() => {
    const onHash = () => setView(pageFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Escape closes whichever sheet is open
  useEffect(() => {
    const onKey = (ev) => { if (ev.key === 'Escape') { setNetSheet(false); setSend(null) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const append = useCallback((entry) => {
    setLog(l => [{ id: nextId.current++, at: new Date().toLocaleTimeString(), ...entry }, ...l].slice(0, 50))
  }, [])

  const toggle = useCallback((id) => {
    setExpanded(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }, [])

  const refreshBalances = useCallback(async (list, network = net, gen = generation.current) => {
    const withBalances = await Promise.all(list.map(async (a) => {
      try {
        const [balance, tokens] = await Promise.all([balanceOf(a.account), tokenBalancesOf(a.account, network)])
        return { ...a, balance, tokens }
      } catch (e) { return { ...a, balance: `error: ${e.message}`, tokens: [] } }
    }))
    if (gen === generation.current) setAccounts(withBalances)
  }, [net])

  // switching signer disposes the previous wallet and rebuilds accounts and balances
  const select = useCallback(async (entry, network = net) => {
    if (!entry.available) return
    setNetSheet(false)
    setSend(null) // its recipients and asset belong to the previous signer and network
    const gen = ++generation.current
    const from = walletRef.current ? selectedId.current : null
    setSwitched(null)
    walletRef.current?.wallet.dispose()
    walletRef.current = null
    setSelected(entry)
    selectedId.current = entry.id
    setAccounts([])
    setCurrent(0)
    setError(null)
    setPhase('connecting')
    try {
      const signer = await entry.build(network)
      const handle = createWallet(signer, network.id)
      if (gen !== generation.current) { handle.wallet.dispose(); return } // superseded by a later switch
      walletRef.current = handle
      const list = await loadAccounts(handle)
      if (gen !== generation.current) return
      setAccounts(list)
      remember(entry.id, list, network.id)
      setPhase('ready')
      // the moment the demo is about: another party holds the key, the wallet did not change
      if (from && from !== entry.id) setSwitched({ id: entry.id, label: entry.label, model: custodyOf(entry).model, at: Date.now() })
      append({
        ok: true,
        signer: entry.label,
        text: `Wallet ready on ${network.label}: ${list.length} account${list.length > 1 ? 's' : ''}, key held by ${entry.label}`,
        details: { signer: entry.id, where: entry.where, network: network.id, chainId: network.chainId, accounts: list.map(a => ({ index: a.index, path: a.path, address: a.address })) }
      })
      await refreshBalances(list, network, gen)
    } catch (e) {
      if (gen !== generation.current) return
      setPhase('error')
      setError(e.message)
      append({ ok: false, signer: entry.label, text: e.message, details: errorDetails(e) })
    }
  }, [append, refreshBalances, net])

  // the page opens on the seed signer, the one that is always there, rather than on an empty phone
  const booted = useRef(false)
  useEffect(() => {
    if (booted.current) return
    booted.current = true
    select(BROWSER_SIGNERS.find(s => s.id === 'seed'))
  }, [select])

  // switching network keeps the signer and rebuilds the wallet on the other chain
  const switchNetwork = useCallback(async (id) => {
    setNetworkId(id)
    setNetSheet(false)
    if (!selected) return
    // a signer without that network (Fireblocks off Sepolia) gives way to the seed, always there
    const next = selected.networks?.includes(id) ? selected : BROWSER_SIGNERS.find(s => s.id === 'seed')
    await select(next, networkOf(id))
  }, [selected, select])

  // the testnet toggle: off is the mainnet default, on is the testnet default; remembered per browser
  const toggleTestnet = useCallback(async (on) => {
    setTestnet(on)
    try { localStorage.setItem(TESTNET_KEY, on ? '1' : '0') } catch {}
    await switchNetwork(on ? DEFAULT_TESTNET : DEFAULT_NETWORK)
  }, [switchNetwork])

  const run = useCallback(async (name, args) => {
    const entry = accounts[current]
    if (!entry) return
    setBusy(name)
    // taken before the action: a switch during a send must not let the refresh below write the
    // previous wallet's accounts under the new selection
    const gen = generation.current
    try {
      const result = await ACTIONS[name](entry.account, walletRef.current?.signer, { net, ...args })
      append({ ...result, signer: selected.label, account: entry.index })
      if (name === 'send') setTimeout(() => { refreshBalances(accounts, net, gen); if (gen === generation.current) setHistoryTick(t => t + 1) }, 15000)
    } catch (e) {
      append({ ok: false, signer: selected.label, account: entry.index, text: e.message, details: errorDetails(e) })
    } finally {
      setBusy(null)
    }
  }, [accounts, current, selected, append, refreshBalances, net])

  // the send sheet: the other accounts the demo controls, resolved once, the current sender excluded
  const openSend = useCallback(async () => {
    const from = accounts[current]?.address
    const usdt = net.tokens[0] ?? null
    const gen = generation.current
    setSend({ targets: [], loading: true, to: null, toLabel: null, amount: usdt ? '1' : DEFAULT_AMOUNT, asset: usdt, gasless: Boolean(usdt && net.gasless && selected?.can?.signAuthorization !== false) })
    const targets = await recipients(signers.filter(s => s.networks?.includes(net.id)), { net, exclude: from })
    if (gen !== generation.current) return // resolved for a signer or network that is gone
    const first = targets.find(g => g.accounts.length)
    setSend(s => s && { ...s, targets, loading: false, to: first?.accounts[0].address ?? null, toLabel: first ? targetLabel(first, first.accounts[0]) : null })
  }, [accounts, current, signers, net, selected])

  const confirmSend = useCallback(async () => {
    let value
    try { value = send.asset ? parseUnits(send.amount || '0', send.asset.decimals) : parseEther(send.amount || '0') } catch { return append({ ok: false, signer: selected.label, text: `bad amount: ${send.amount}` }) }
    const args = { to: send.to, toLabel: send.toLabel, value, asset: send.asset, gasless: send.gasless }
    setSend(null)
    await run('send', args)
  }, [send, run, append, selected])

  const copy = useCallback(async (text) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1200) } catch {}
  }, [])

  // the banner of a switch leaves by itself
  useEffect(() => {
    if (!switched) return
    const timer = setTimeout(() => setSwitched(null), 6000)
    return () => clearTimeout(timer)
  }, [switched])

  // before the demo: every provider behind the service resolves its account (no signature spent),
  // its card says whether it answered; the button asks each one for a test signature
  const runChecks = useCallback((sign = false) => {
    for (const s of signers) {
      if (knownHealth(s) || !s.available || !s.networks?.includes(net.id)) continue
      setHealth(h => ({ ...h, [s.id]: { state: 'checking' } }))
      checkSigner(s, net, { sign }).then(verdict => setHealth(h => ({ ...h, [s.id]: verdict })))
    }
  }, [signers, net])
  useEffect(() => { runChecks() }, [runChecks])
  const healthOf = (s) => knownHealth(s) ?? health[s.id] ?? { state: 'checking' }
  const tried = signers.filter(s => !knownHealth(s) && s.available && s.networks?.includes(net.id))
  const checking = tried.some(s => healthOf(s).state === 'checking')
  const failing = tried.filter(s => healthOf(s).state === 'failing')

  // on a narrow screen the signers are a strip to swipe: the chosen one is brought into view,
  // by scrolling the strip itself so the page does not move
  const railRef = useRef(null)
  useEffect(() => {
    const strip = railRef.current
    const card = strip?.querySelector('.signer.active')
    if (!card || strip.scrollWidth <= strip.clientWidth) return
    const box = card.getBoundingClientRect()
    strip.scrollTo({ left: strip.scrollLeft + box.left - strip.getBoundingClientRect().left - (strip.clientWidth - box.width) / 2, behavior: 'smooth' })
  }, [selected?.id])

  const account = accounts[current]
  const balance = shortBalance(account?.balance)

  // what the sender holds of the chosen asset, and whether the amount fits; gasless takes its fee
  // from the same token, so the balance must exceed the amount, not just cover it
  const sendCheck = (() => {
    if (!send || !account) return null
    const held = send.asset ? account.tokens?.find(t => t.address === send.asset.address)?.balance : account.balance
    if (held === null || held === undefined || typeof held !== 'string' || held.startsWith('error')) return null
    let value
    try { value = send.asset ? parseUnits(send.amount || '0', send.asset.decimals) : parseEther(send.amount || '0') } catch { return 'not a number' }
    const balance = send.asset ? parseUnits(held, send.asset.decimals) : parseEther(held)
    if (value <= 0n) return 'amount must be above zero'
    if (balance === 0n) return `this account holds no ${send.asset ? send.asset.symbol : net.native} on ${net.label}`
    if (value > balance) return `above the balance of ${shortBalance(held)} ${send.asset ? send.asset.symbol : net.native}`
    if (send.gasless && value === balance) return 'leave some for the paymaster fee'
    return null
  })()


  // history of the selected account, reloaded when the account changes and after a send;
  // "loading" is derived: the history on hand is for another address, or a refresh is pending
  useEffect(() => {
    if (!account?.address) return
    let alive = true
    loadHistory(account.address, 20, net.id)
      .then(h => alive && setHistory({ ...h, address: account.address, tick: historyTick, network: net.id }))
      .catch(e => alive && setHistory({ error: e.message, address: account.address, entries: [], tick: historyTick, network: net.id }))
    return () => { alive = false }
  }, [account?.address, historyTick, net.id])
  const historyView = account
    ? (history && history.address === account.address && history.tick === historyTick && history.network === net.id ? history : { loading: true })
    : null

  return (
    <div className='page'>
      <header className='topbar'>
        <div className='topbar-inner'>
          <div className='topbar-left'>
            <a className='brand' href='https://github.com/G9NCUE/wdk-atlas' aria-label='WDK Atlas'>
              <img src='/assets/wdk-logo.svg' alt='WDK' width='170' height='61' />
            </a>
            <div className='topbar-title'>
              <h1>{PAGES.find(p => p.id === view).label}</h1>
              <p className='subtitle'>{PAGES.find(p => p.id === view).subtitle(net, signers.length)}</p>
            </div>
            <ul className='nav' role='tablist' aria-label='Pages'>
              {PAGES.map(p => (
                <li key={p.id}>
                  <a href={p.hash} className={p.advanced ? 'quiet' : ''} role='tab' aria-selected={view === p.id} aria-current={view === p.id ? 'page' : undefined}>
                    <span className='full'>{p.short}</span>{p.brief && <span className='brief'>{p.brief}</span>}{p.advanced && <small>advanced</small>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <div className='topbar-right'>
            <label className='testnet-toggle' title='Testnet mode: Sepolia instead of Arbitrum One'>
              <input type='checkbox' checked={testnet} disabled={phase === 'connecting'} onChange={ev => toggleTestnet(ev.target.checked)} />
              <span className='knob' aria-hidden='true' />
              Testnet
            </label>
            <div className='view-toggle' role='group' aria-label='Layout'>
              <button aria-pressed={!devOpen} onClick={() => setDevOpen(false)}>{view === 'wallet' ? 'Phone' : 'Page'}</button>
              <button aria-pressed={devOpen} onClick={() => setDevOpen(true)}>{view === 'wallet' ? 'Phone + log' : 'Page + log'}</button>
            </div>
            <a className='gh-link' href='https://github.com/G9NCUE/wdk-signers-demo' aria-label='Source on GitHub' title='Source on GitHub'>
              <svg viewBox='0 0 16 16' width='20' height='20' aria-hidden='true' fill='currentColor'><path d='M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z' /></svg>
            </a>
          </div>
        </div>
      </header>

      <div className={`stage ${devOpen ? '' : 'solo'} ${view === 'multisig' ? 'wide' : 'wallet'}`}>
        {view === 'multisig' && <Multisig signers={signers} net={net} append={append} serviceError={serviceError} devOpen={devOpen} />}
        {view === 'wallet' && (
          <>
            <section className='intro'>
              <h2>One wallet.{' '}<br />{COUNT[signers.length] ?? signers.length} ways to hold the key.</h2>
              <p>Choose who holds the key. The wallet, its balances and the app code stay the same.</p>
            </section>

            {/* the signers beside the phone: switching one is the demo, so it is never behind a menu */}
            <section className='rail' aria-label='Signers'>
              <div className='rail-head'>
                <h4 className='eyebrow'>Who holds the key</h4>
                {tried.length > 0 && (
                  <button className={`recheck ${checking ? 'checking' : failing.length ? 'failing' : 'ready'}`} onClick={() => runChecks(true)} disabled={checking} title='Each provider was asked for its account when the page loaded. Click to have each one sign a test message.'>
                    {checking ? 'checking providers…' : failing.length ? `${failing.length} not responding · test signatures` : tried.every(s => healthOf(s).signed) ? 'all providers signed a test' : 'all providers reachable · test signatures'}
                  </button>
                )}
              </div>
              <ul className='signers' ref={railRef}>
                {signers.map(s => {
                  const custody = custodyOf(s)
                  const here = s.available && s.networks?.includes(net.id)
                  const state = here ? healthOf(s) : null
                  return (
                    <li key={s.id}>
                      <button className={`signer ${selected?.id === s.id ? 'active' : ''} ${here ? '' : 'off'}`} onClick={() => select(s)} disabled={!here} aria-pressed={selected?.id === s.id} title={s.kind}>
                        <span className='label'>
                          {state && <span className={`health ${state.state}`} title={healthLabel(state)} role='img' aria-label={healthLabel(state)} />}
                          {s.label}
                        </span>
                        <span className={`where ${s.key}`} title={s.where === 'service' ? 'signs through the signer service' : 'signs in the browser'}>{s.key}</span>
                        <span className='model'>{custody.model}</span>
                        {custody.for && <span className='for'><span>For</span> {custody.for}</span>}
                        <span className='kind'>{custody.lives}</span>
                        {state?.state === 'failing' && <span className='reason' title={state.reason}>{state.signed ? 'test signature failed' : 'not reachable'}: {brief(state.reason)}</span>}
                        {!s.available && <span className='reason'>{s.reason}</span>}
                        {s.available && !s.networks?.includes(net.id) && <span className='reason'>not configured for {net.label}, switch to {s.networks.map(id => NETWORKS[id].label).join(' or ')}</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {serviceError && <p className='warn'>Signer service unreachable: {serviceError}. Run <code>npm run service</code>.</p>}
            </section>

          </>
        )}
        {view === 'wallet' && <div className='phone' aria-label='Phone mock'>
          <span className='side mute' aria-hidden='true' />
          <span className='side vol-up' aria-hidden='true' />
          <span className='side vol-down' aria-hidden='true' />
          <span className='side power' aria-hidden='true' />
          <div className='screen'>
            <div className='island' aria-hidden='true' />
            <div className='statusbar' aria-hidden='true'>
              <span className='time'>9:41</span>
              <span className='sig'>
                <svg width='18' height='12' viewBox='0 0 18 12'><rect x='0' y='8' width='3' height='4' rx='.8' /><rect x='5' y='5.5' width='3' height='6.5' rx='.8' /><rect x='10' y='3' width='3' height='9' rx='.8' /><rect x='15' y='0' width='3' height='12' rx='.8' /></svg>
                <svg width='16' height='12' viewBox='0 0 16 12'><path d='M8 11.2 5.9 9a3 3 0 0 1 4.2 0zM3.7 6.8a6.1 6.1 0 0 1 8.6 0l-1.5 1.5a4 4 0 0 0-5.6 0zM1.2 4.3a9.6 9.6 0 0 1 13.6 0l-1.5 1.5a7.5 7.5 0 0 0-10.6 0z' /></svg>
                <svg width='27' height='13' viewBox='0 0 27 13'><rect x='.5' y='.5' width='22' height='12' rx='3.5' fill='none' stroke='currentColor' opacity='.4' /><rect x='2' y='2' width='17' height='9' rx='2' /><path d='M24.5 4.5v4a2 2 0 0 0 0-4z' opacity='.4' /></svg>
              </span>
            </div>

            <div className='phone-top'>
              <span className='chip'>
                <span className={`state-dot ${phase}`} />
                {selected ? selected.label : 'Choose a signer'}
                {selected && <span className='model'>{custodyOf(selected).model}</span>}
              </span>
              <button className='icon' title='refresh balances' disabled={phase !== 'ready'} onClick={() => refreshBalances(accounts)}>↻</button>
            </div>

            <div className='switched-slot' role='status'>
              {switched && (
                <div className='switched' key={switched.at}>
                  <b>Now signing with {switched.label}</b>
                  <span>{switched.model} · app code changed: <em>0 lines</em></span>
                </div>
              )}
            </div>

            <section className={`tile ${phase}`}>
              <div className='tile-top'>
                <span className='tile-label'>{account ? (selected.isDerivable === false ? 'Account' : `Account ${account.index}`) : selected ? selected.label : 'Wallet'}</span>
                <button className={`status-pill ${net.testnet ? 'plain' : 'warn'} as-button`} onClick={() => setNetSheet(true)} aria-haspopup='dialog' title='switch network'>{net.label}</button>
              </div>
              {(() => {
                // the card leads with the network's primary asset (USDT0 on Arbitrum), the others follow
                const lead = net.primary ? account?.tokens?.find(t => t.symbol === net.primary) : null
                const leadValue = net.primary ? shortBalance(lead?.balance) : balance
                const leadUnit = net.primary ?? net.native
                const rest = net.primary
                  ? [{ symbol: net.native, balance }, ...(account?.tokens ?? []).filter(t => t.symbol !== net.primary)]
                  : (account?.tokens ?? [])
                return (
                  <>
                    <div className='tile-value' title={net.primary ? (lead?.balance ?? '') : (account?.balance ?? '')}>
                      {phase === 'connecting' || (phase === 'ready' && account && leadValue === null) ? <span className='skeleton' /> : (account ? leadValue ?? '—' : '—')}
                      {account && phase === 'ready' && leadValue !== null && <span className='unit'>{leadUnit}</span>}
                    </div>
                    {account && rest.length > 0 && (
                      <div className='tokens'>
                        {rest.map(t => <span key={t.symbol} className='token'><b>{shortBalance(t.balance) ?? '…'}</b> {t.symbol}</span>)}
                      </div>
                    )}
                  </>
                )
              })()}
              <div className='addr'>
                {account
                  ? (
                    <>
                      <code title={account.address}>{shortAddress(account.address)}</code>
                      <button className='mini' onClick={() => copy(account.address)}>{copied ? 'copied' : 'copy'}</button>
                      <a className='mini' href={`${net.explorer}/address/${account.address}`} target='_blank' rel='noreferrer'>explorer</a>
                    </>
                    )
                  : <span>{phase === 'connecting' ? 'connecting…' : phase === 'error' ? 'could not connect' : 'no signer selected'}</span>}
              </div>
              {account?.path && <div className='path'>{account.path}</div>}
            </section>

            {accounts.length > 1 && (
              <div className='pills'>
                {accounts.map((a, i) => (
                  <button key={a.index} className={`pill ${i === current ? 'active' : ''}`} onClick={() => setCurrent(i)} title={a.address}>
                    #{a.index} <span>{net.primary && a.tokens?.[0] ? `${shortBalance(a.tokens[0].balance) ?? '…'} ${a.tokens[0].symbol} · ${shortBalance(a.balance) ?? '…'} ${net.native}` : `${shortBalance(a.balance) ?? '…'}${a.tokens?.[0] ? ` · ${shortBalance(a.tokens[0].balance)} ${a.tokens[0].symbol}` : ''}`}</span>
                  </button>
                ))}
              </div>
            )}

            {error && <p className='warn'>{error}</p>}
            {selected?.id === 'ledger' && phase === 'connecting' && <p className='hint'>Pick the device in the browser prompt, unlock it, open the Ethereum app.</p>}
            {selected?.id === 'metamask' && phase === 'connecting' && <p className='hint'>Approve the connection in the wallet.</p>}

            <div className='actions'>
              {ACTION_LIST.map(a => {
                const allowed = selected?.can?.[a.name] !== false
                return (
                  <button
                    key={a.name}
                    className='action'
                    disabled={!account || busy !== null || !allowed}
                    title={allowed ? a.label : `${selected.label} cannot ${a.label.toLowerCase()} for an application`}
                    onClick={() => (a.name === 'send' ? openSend() : run(a.name))}
                  >
                    <span className='glyph' aria-hidden='true'>{busy === a.name ? '…' : a.icon}</span>
                    <span>{a.label}</span>
                  </button>
                )
              })}
            </div>

            <section className='history'>
              <div className='history-head'>
                <h4 className='eyebrow'>History{account?.index !== undefined ? ` · #${account.index}` : ''}</h4>
                {historyView && !historyView.loading && (
                  <button className='link small' onClick={() => setHistoryTick(t => t + 1)}>refresh</button>
                )}
              </div>
              {!account && <p className='muted'>Pick a signer to see its transactions.</p>}
              {historyView?.loading && <p className='muted'>Loading…</p>}
              {historyView?.error && <p className='warn'>{historyView.error}</p>}
              {historyView && !historyView.loading && !historyView.error && historyView.entries.length === 0 && <p className='muted'>No transaction yet on this address.</p>}
              {historyView && !historyView.loading && historyView.entries.length > 0 && <HistoryList entries={historyView.entries} />}
              {historyView && !historyView.loading && historyView.sources && (
                <p className='sources'>
                  ETH via Blockscout{historyView.sources.blockscout !== 'ok' ? ` (${historyView.sources.blockscout})` : ''} · USDT via WDK indexer{historyView.sources.wdkIndexer !== 'ok' ? ` (${historyView.sources.wdkIndexer})` : ''}
                </p>
              )}
            </section>

            {netSheet && (
              <div className='sheet-backdrop' onClick={() => setNetSheet(false)}>
                <div className='sheet' role='dialog' aria-label='Choose a network' onClick={ev => ev.stopPropagation()}>
                  <div className='grip' />
                  <h4 className='eyebrow'>Network</h4>
                  <ul className='signers'>
                    {networksFor(testnet).map(n => {
                      const supported = !selected || selected.networks?.includes(n.id)
                      return (
                        <li key={n.id}>
                          <button className={`signer ${n.id === net.id ? 'active' : ''} ${supported ? '' : 'off'}`} disabled={!supported || phase === 'connecting'} onClick={() => switchNetwork(n.id)}>
                            <span className='label'>{n.label}</span>
                            <span className={`where ${n.testnet ? 'local' : 'remote'}`}>{n.testnet ? 'testnet' : 'mainnet'}</span>
                            <span className='kind'>chain {n.chainId}{n.tokens.length ? `, ${n.tokens.map(t => t.symbol).join(', ')}` : ''}{n.gasless ? ', gasless in ' + n.gasless.paymasterToken.symbol : ''}</span>
                            {!supported && <span className='reason'>{selected.label} is configured for {selected.networks.map(id => NETWORKS[id].label).join(', ')} only</span>}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </div>
            )}
            {send && (
              <div className='sheet-backdrop' onClick={() => setSend(null)}>
                <div className='sheet' role='dialog' aria-label='Send' onClick={ev => ev.stopPropagation()}>
                  <div className='grip' />
                  <h4 className='eyebrow'>Send from {selected.label}{account?.index !== undefined ? ` #${account.index}` : ''}</h4>
                  {net.tokens.length > 0 && (
                    <div className='assets'>
                      {[{ symbol: net.native, address: null }, ...net.tokens].map(asset => (
                        <button key={asset.symbol} className={`pill ${(send.asset?.address ?? null) === asset.address ? 'active' : ''}`} onClick={() => setSend(s => ({ ...s, asset: asset.address ? asset : null, amount: asset.address ? '1' : DEFAULT_AMOUNT, gasless: Boolean(asset.address && net.gasless && selected?.can?.signAuthorization !== false) }))}>
                          {asset.symbol}
                        </button>
                      ))}
                    </div>
                  )}
                  <label className='field'>
                    <span className='eyebrow'>Amount</span>
                    <span className='input'>
                      <input inputMode='decimal' value={send.amount} onChange={ev => setSend(s => ({ ...s, amount: ev.target.value }))} />
                      <span className='unit'>{send.asset ? send.asset.symbol : net.native}</span>
                    </span>
                    <span className='muted small'>
                      balance {send.asset ? `${shortBalance(account?.tokens?.find(t => t.address === send.asset.address)?.balance) ?? '…'} ${send.asset.symbol}` : `${shortBalance(account?.balance) ?? '…'} ${net.native}`}{send.gasless ? `, gas paid in ${send.asset.symbol}` : `, gas in ${net.native} on top`}
                    </span>
                  </label>
                  {send.asset && net.gasless && (
                    <label className={`switch ${selected?.can?.signAuthorization === false ? 'off' : ''}`} title={selected?.can?.signAuthorization === false ? `${selected.label} cannot sign the EIP-7702 authorization` : ''}>
                      <input type='checkbox' checked={send.gasless} disabled={selected?.can?.signAuthorization === false} onChange={ev => setSend(s => ({ ...s, gasless: ev.target.checked }))} />
                      <span className='knob' aria-hidden='true' />
                      <span>Gasless: pay gas in {net.gasless.paymasterToken.symbol} through the 7702 account and the paymaster</span>
                    </label>
                  )}
                  <div className='eyebrow'>To, another account of this demo</div>
                  {send.loading && <p className='muted'>Resolving the other signers' accounts…</p>}
                  {!send.loading && !send.targets.some(g => g.accounts.length) && <p className='muted'>No other account available. Connect Ledger or MetaMask, or configure a provider.</p>}
                  <ul className='targets'>
                    {send.targets.map(g => (
                      <li key={g.id}>
                        <div className='target-group'><span className='label'>{g.label}</span><span className={`where ${g.key}`}>{g.key}</span>{g.error && <span className='reason'>{g.error}</span>}</div>
                        {g.accounts.map(a => {
                          const label = targetLabel(g, a)
                          return (
                            <button key={a.address} className={`target ${send.to === a.address ? 'active' : ''}`} onClick={() => setSend(s => ({ ...s, to: a.address, toLabel: label }))} title={a.address}>
                              <span>{a.index !== undefined ? `#${a.index}` : 'account'}</span><code>{shortAddress(a.address)}</code>
                            </button>
                          )
                        })}
                      </li>
                    ))}
                  </ul>
                  {sendCheck && <p className='warn'>{sendCheck}</p>}
                  <div className='sheet-actions'>
                    <button className='btn' onClick={() => setSend(null)}>Cancel</button>
                    <button className='btn primary' disabled={!send.to || send.loading || Boolean(sendCheck)} onClick={confirmSend}>Send {send.amount || '0'} {send.asset ? send.asset.symbol : net.native}{send.toLabel ? ` to ${send.toLabel}` : ''}{send.gasless ? ', gasless' : ''}</button>
                  </div>
                </div>
              </div>
            )}
            <span className='home' aria-hidden='true' />
          </div>
        </div>}

        {/* beside the phone: the code behind the wallet on the Signers page, then the developer log */}
        {(devOpen || view === 'wallet') && (
          <aside className='dev'>
            {view === 'wallet' && selected && (() => {
              const { setup, app } = snippetOf(selected)
              return (
                <section className='snippet' aria-label='The code behind this wallet'>
                  <h4 className='eyebrow'>The code behind it</h4>
                  <pre>
                    {setup.map(l => <span key={l.text} className={`line ${l.changes ? 'changes' : ''}`}>{l.text}</span>)}
                    <span className='line gap' />
                    {app.map(l => <span key={l} className='line same'>{l}</span>)}
                  </pre>
                  <p><b>The highlighted line</b> is where {selected.label} is chosen. The calls the app makes below it are identical for every signer.</p>
                </section>
              )
            })()}
            <div id='dev-top' />
            {devOpen && <Log log={log} expanded={expanded} toggle={toggle} setExpanded={setExpanded} clear={() => { setLog([]); setExpanded(new Set()) }} />}
          </aside>
        )}
      </div>
    </div>
  )
}

// The phone in a real Chrome: pick a signer among the cards beside it, see the accounts, balances and history, sign a message,
// sign a populated transaction, read the log. Nothing is broadcast. Needs `npm run dev` up and the
// Chrome that Playwright drives through its `chrome` channel. Skips cleanly when either is missing.
// Run: npm run test:browser
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

const URL = process.env.DEMO_URL || 'http://localhost:5173/'
const SIGNER = process.env.DEMO_SIGNER || 'Dfns'

let browser, page, errors, failed, skip
before(async () => {
  try { await fetch(URL) } catch { skip = `dev server not reachable at ${URL}, run npm run dev`; return }
  let chromium
  try { ({ chromium } = await import('playwright')) } catch { skip = 'playwright not installed, npm install --save-dev playwright'; return }
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
  } catch (e) { skip = `chrome not available: ${e.message.split('\n')[0]}`; return }
  page = await browser.newPage({ viewport: { width: 1280, height: 1100 } })
  errors = []
  page.on('pageerror', e => errors.push('pageerror: ' + e.message))
  // a response that failed is judged by its URL below, so its console line is left out here
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  failed = []
  page.on('response', r => { if (r.status() >= 400) failed.push(`${r.status()} ${new globalThis.URL(r.url()).pathname}`) })
})
after(async () => { await browser?.close() })

const guard = (t) => { if (skip) { t.skip(skip); return true } return false }

test('the cards beside the phone list the browser signers, then the ones the service offers, with their custody badge', async (t) => {
  if (guard(t)) return
  await page.goto(URL)
  await page.waitForSelector('.rail .signer')
  assert.match(await page.$eval('.intro h2', h => h.textContent), /^One wallet\. \w+ ways to hold the key\.$/)
  // the suite runs on the testnet; the default is mainnet, behind the toggle
  if (!(await page.$eval('.testnet-toggle input', i => i.checked))) await page.click('.testnet-toggle')
  await page.waitForFunction(() => document.querySelector('.tile .status-pill')?.textContent === 'Sepolia')
  const rows = await page.$$eval('.rail .signer', els => els.map(b => [b.querySelector('.label').textContent, b.querySelector('.where').textContent, !b.disabled]))
  // the service may hide providers (HIDDEN_SIGNERS), so its own list says which remote ones to expect
  const remote = await page.evaluate(() => fetch('/api/signers').then(r => r.json()).then(l => l.map(s => s.label)))
  assert.deepEqual(rows.map(r => r[0]), ['Seed phrase', 'Ledger', 'MetaMask', ...remote])
  assert.deepEqual(rows.map(r => r[1]), ['local', 'hardware', 'extension', ...remote.map(() => 'remote')])
  assert.equal(rows[0][2], true, 'the seed signer is always available')
  // the code behind the wallet names the chosen signer on its highlighted line, and only there
  assert.match(await page.$eval('.snippet .line.changes', l => l.textContent), /new SeedSignerEvm\(/)
  assert.equal(await page.$$eval('.snippet .line.changes', l => l.length), 1)
  // each card says who the signer is for, and whether it is ready: the seed always is
  assert.equal(await page.$eval('.rail .signer .for', f => f.textContent), 'For Consumer apps')
  assert.ok(await page.$('.rail .signer:has-text("Seed phrase") .health.local'))
  assert.equal(await page.$('.switched'), null, 'no switch yet, no banner')
})

test(`${SIGNER}: accounts, balances and history load on the phone`, async (t) => {
  if (guard(t)) return
  const row = await page.$(`.rail .signer:has-text("${SIGNER}")`)
  if (await row.isDisabled()) return t.skip(`${SIGNER} is unavailable: ${await row.$eval('.reason', e => e.textContent)}`)
  await row.click()
  await page.waitForSelector('.state-dot.ready', { timeout: 60000 })
  assert.equal(await page.$eval('.rail .signer.active .label', l => l.textContent), SIGNER)
  assert.match(await page.$eval('.switched', b => b.textContent), new RegExp(`Now signing with ${SIGNER}.*app code changed: 0 lines`))
  assert.doesNotMatch(await page.$eval('.snippet .line.changes', l => l.textContent), /SeedSignerEvm/, 'the highlighted line follows the signer')
  await page.waitForFunction(() => /ETH/.test(document.querySelector('.tile-value')?.textContent || ''), null, { timeout: 30000 })
  const address = await page.$eval('.tile .addr code', c => c.getAttribute('title'))
  assert.match(address, /^0x[0-9a-fA-F]{40}$/)
  const pills = await page.$$eval('.pill', p => p.length)
  assert.ok(pills === 0 || pills === 3, 'three accounts for a derivable signer, none shown for a single key')
  await page.waitForFunction(() => !/Loading/.test(document.querySelector('.history')?.innerText || ''), null, { timeout: 30000 })
  const history = await page.$eval('.history', e => e.innerText)
  assert.match(history, /History|HISTORY/)
  assert.match(history, /via Blockscout|VIA BLOCKSCOUT/)
})

test(`${SIGNER}: sign message and sign tx succeed and land in the log with their details`, async (t) => {
  if (guard(t)) return
  if (!(await page.$('.state-dot.ready'))) return t.skip('no signer ready')
  // the page opens without the log; once asked for it is folded, showing its latest entry
  assert.equal(await page.$('.log'), null)
  await page.click('.view-toggle button:has-text("Phone + log")')
  assert.match(await page.$eval('.log .latest', p => p.textContent), new RegExp(`^${SIGNER} Wallet ready on `))
  await page.click('.log-head .toggle')
  for (const [button, pattern] of [['Sign message', /^Message signed and verified/], ['Sign tx', /^Transaction signed and verified.*Not sent$/]]) {
    const before = await page.$$eval('.log li', l => l.length)
    await page.click(`.action:has-text("${button}")`)
    await page.waitForFunction((n) => document.querySelectorAll('.log li').length > n, before, { timeout: 60000 })
    const text = await page.$eval('.log li:first-child .what', e => e.textContent)
    if (/quota|Resource exhausted/i.test(text)) return t.skip(`${SIGNER}: provider quota, ${text}`)
    assert.match(text, pattern)
    await page.click('.log li:first-child .row')
    const details = JSON.parse(await page.$eval('.log li:first-child .details', d => d.textContent))
    assert.ok(details.address && details.signature, `${button}: details carry the address and the signature`)
    if (button === 'Sign tx') assert.equal(details.recovered, details.address)
  }
})

test(`${SIGNER}: the send sheet lists the other demo accounts, then is cancelled, nothing sent`, async (t) => {
  if (guard(t)) return
  if (!(await page.$('.state-dot.ready'))) return t.skip('no signer ready')
  const sender = await page.$eval('.tile .addr code', c => c.getAttribute('title'))
  await page.click('.action:has-text("Send")')
  await page.waitForSelector('.targets')
  await page.waitForFunction(() => !/Resolving/.test(document.querySelector('.sheet')?.innerText || ''), null, { timeout: 60000 })
  const targets = await page.$$eval('.target', ts => ts.map(t => [t.getAttribute('title'), t.closest('li').querySelector('.label').textContent]))
  assert.ok(targets.length >= 2, 'at least the seed accounts are offered')
  assert.ok(targets.some(([, label]) => label === 'Seed phrase'), 'the seed accounts are always there')
  assert.ok(targets.every(([addr]) => addr.toLowerCase() !== sender.toLowerCase()), 'the sender is never a target')
  const primary = await page.$eval('.btn.primary', b => [b.textContent, b.disabled])
  assert.match(primary[0], /^Send 0\.0005 ETH to /)
  assert.equal(primary[1], false)
  await page.fill('.field input', '0.001')
  assert.match(await page.$eval('.btn.primary', b => b.textContent), /^Send 0\.001 ETH to /)
  const logBefore = await page.$$eval('.log li', l => l.length)
  await page.click('.btn:has-text("Cancel")')
  assert.equal((await page.$$('.targets')).length, 0, 'sheet closed')
  assert.equal(await page.$$eval('.log li', l => l.length), logBefore, 'nothing was sent')
})

test('the testnet toggle off puts the seed signer on Arbitrum with USDT0 balances and a gasless USDT0 send', async (t) => {
  if (guard(t)) return
  // the seed signer is on every network; the default browser signer may not be
  await page.click('.rail .signer:has-text("Seed phrase")')
  await page.waitForSelector('.state-dot.ready', { timeout: 60000 })
  await page.click('.tile .status-pill')
  await page.waitForSelector('.sheet')
  assert.deepEqual(await page.$$eval('.sheet .signer .label', els => els.map(e => e.textContent)), ['Sepolia'], 'testnet mode lists the testnets')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sheet', { state: 'detached' })
  await page.click('.testnet-toggle')
  await page.waitForSelector('.state-dot.ready', { timeout: 60000 })
  // on Arbitrum the card leads with USDT0 and ETH follows in the small row
  await page.waitForFunction(() => /USDT0/.test(document.querySelector('.tile-value')?.textContent || ''), null, { timeout: 30000 })
  assert.equal(await page.$eval('.tile .status-pill', e => e.textContent), 'Arbitrum One')
  assert.match(await page.$eval('.tokens', e => e.textContent), /ETH/)
  await page.click('.action:has-text("Send")')
  await page.waitForSelector('.targets')
  await page.waitForFunction(() => !/Resolving/.test(document.querySelector('.sheet')?.innerText || ''), null, { timeout: 60000 })
  assert.deepEqual(await page.$$eval('.assets .pill', p => p.map(x => x.textContent)), ['ETH', 'USDT0'])
  assert.match(await page.$eval('.btn.primary', b => b.textContent), /^Send 1 USDT0 to .*, gasless$/)
  await page.click('.btn:has-text("Cancel")')
  await page.click('.tile .status-pill')
  assert.deepEqual(await page.$$eval('.sheet .signer .label', els => els.map(e => e.textContent)), ['Arbitrum One'], 'mainnet mode lists the mainnets')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sheet', { state: 'detached' })
  await page.click('.testnet-toggle')
  await page.waitForSelector('.state-dot.ready', { timeout: 60000 })
  assert.equal(await page.$eval('.tile .status-pill', e => e.textContent), 'Sepolia')
})

test('no page errors during the run', (t) => {
  if (guard(t)) return
  assert.deepEqual(errors, [])
  // the readiness check of another provider may fail (a dead key shows as a red dot on its card);
  // nothing else may, and nothing of the signer under test
  const others = new RegExp(`^5\\d\\d /api/signers/(?!${SIGNER.toLowerCase()}/)`)
  assert.deepEqual(failed.filter(f => !others.test(f)), [])
})

// What changes on Vercel, offline: the passcode gate (routing middleware and service), the origin
// rule without local origins, a derived path served by an instance that never saw the derive call,
// and the Safe document in a Blob store written by several instances at once.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { HDNodeWallet, Wallet, hexlify, randomBytes } from 'ethers'
import { BlobPreconditionFailedError } from '@vercel/blob'
import { SeedSignerEvm } from '@tetherto/wdk-wallet-evm/signers'
import middleware from '../middleware.js'
import { COOKIE, LOGIN_PATH, issue, matches, valid } from '../server/gate.js'
import SafeBlobStore from '../server/safe/blob-store.js'
import LocalCoordinator from '../src/lib/safe/local-coordinator.js'
import { registryOf, startService } from './helpers/service.js'

const MNEMONIC = 'test test test test test test test test test test test junk'
const PASSCODE = 'correct horse battery staple'
const services = []
after(() => Promise.all(services.map(s => s.close())))

test('a session is an expiry and its MAC under the passcode: tampered, expired or from another passcode, it is refused', async () => {
  const token = await issue(PASSCODE)
  assert.equal(await valid(token, PASSCODE), true)
  assert.equal(await valid(token, 'another passcode'), false)
  assert.equal(await valid(token.replace(/^\d/, d => String((+d + 1) % 10)), PASSCODE), false)
  assert.equal(await valid(await issue(PASSCODE, Date.now() - 31 * 86_400_000), PASSCODE), false)
  assert.equal(await valid(null, PASSCODE), false)
  assert.equal(await matches(PASSCODE, PASSCODE), true)
  assert.equal(await matches('correct horse', PASSCODE), false)
  assert.equal(await matches(undefined, PASSCODE), false)
})

test('the middleware lets everything through without DEMO_PASSCODE, and only the passcode page with it', async () => {
  const at = (path, init) => middleware(new Request(`https://demo.example${path}`, init))
  const passes = (res) => res.headers.get('x-middleware-next') === '1'
  delete process.env.DEMO_PASSCODE
  assert.ok(passes(await at('/')), 'no passcode set, no gate')

  process.env.DEMO_PASSCODE = PASSCODE
  try {
    const page = await at('/?x=1')
    assert.equal(page.status, 401)
    const html = await page.text()
    assert.match(html, /name="passcode"/)
    assert.match(html, /name="next" value="\/\?x=1"/)
    assert.equal((await at('/assets/index-abc.js')).status, 401, 'the bundle, which may carry the demo seed, is gated')
    const api = await at('/api/signers')
    assert.equal(api.status, 401)
    assert.deepEqual(await api.json(), { error: 'passcode required' })
    assert.ok(passes(await at('/assets/fonts/Inter-latin.woff2')), 'the passcode page needs its fonts')
    const icons = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]* href="([^"]+)"/g)].map(m => m[1])
    assert.deepEqual(icons, ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png'])
    for (const icon of icons) assert.ok(passes(await at(icon)), `${icon} is served without the passcode`)

    const login = (passcode, next) => at(LOGIN_PATH, { method: 'POST', body: new URLSearchParams({ passcode, next }) })
    const wrong = await login('guess', '/')
    assert.equal(wrong.status, 401)
    assert.match(await wrong.text(), /not the passcode/)
    assert.equal(wrong.headers.get('set-cookie'), null)

    const right = await login(PASSCODE, '/#multisig')
    assert.equal(right.status, 303)
    assert.equal(right.headers.get('location'), '/#multisig')
    const cookie = right.headers.get('set-cookie')
    assert.match(cookie, new RegExp(`^${COOKIE}=\\d+\\.[\\w-]+; Path=/; Max-Age=\\d+; HttpOnly; Secure; SameSite=Lax$`))
    const session = cookie.split(';')[0]
    assert.ok(passes(await at('/', { headers: { cookie: session } })))
    assert.ok(passes(await at('/api/signers', { headers: { cookie: `other=1; ${session}` } })))

    assert.equal((await login(PASSCODE, '//evil.example/')).headers.get('location'), '/', 'never sent to another origin')
    assert.equal((await login(PASSCODE, 'https://evil.example/')).headers.get('location'), '/')
  } finally {
    delete process.env.DEMO_PASSCODE
  }
})

test('the service checks the passcode again, and without local origins serves its own origin only', async () => {
  const service = await startService(registryOf([{ id: 'hd', label: 'HD', kind: 'derivable', root: new SeedSignerEvm(MNEMONIC) }]), { passcode: PASSCODE, localOrigins: false })
  services.push(service)
  const url = `${service.baseUrl}/signers`
  const session = `${COOKIE}=${await issue(PASSCODE)}`
  assert.equal((await fetch(url)).status, 401)
  assert.equal((await fetch(url, { headers: { cookie: `${COOKIE}=${await issue('old passcode')}` } })).status, 401)
  assert.equal((await fetch(url, { headers: { cookie: session } })).status, 200)
  const own = new URL(service.baseUrl).origin
  assert.equal((await fetch(url, { headers: { cookie: session, origin: own } })).status, 200, 'the page on the same host')
  assert.equal((await fetch(url, { headers: { cookie: session, origin: 'http://localhost:5173' } })).status, 403, 'no local origin on a deployment')
  assert.equal((await fetch(url, { headers: { cookie: session, origin: 'https://evil.example' } })).status, 403)
})

test('a derived path is served by an instance that never saw the derive call', async () => {
  // two services on one key, as two function instances: the first derives, the second only signs
  const one = await startService(registryOf([{ id: 'hd', label: 'HD', kind: 'derivable', root: new SeedSignerEvm(MNEMONIC) }]))
  const two = await startService(registryOf([{ id: 'hd', label: 'HD', kind: 'derivable', root: new SeedSignerEvm(MNEMONIC) }]))
  services.push(one, two)
  const call = (service, op, body) => fetch(`${service.baseUrl}/signers/hd/${op}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
  const { path } = await call(one, 'derive', { relPath: "0'/0/2" })
  assert.equal(path, "m/44'/60'/0'/0/2")
  const { address } = await call(two, 'address', { path })
  assert.equal(address, HDNodeWallet.fromPhrase(MNEMONIC, undefined, path).address)
  const res = await fetch(`${two.baseUrl}/signers/hd/address`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: "m/44'/0'/0'/0/0" }) })
  assert.equal(res.status, 500, 'a path outside m/44\'/60\' is not taken for another one')
  assert.match((await res.json()).error, /not an Ethereum path/)
})

// @vercel/blob's get and put over one in-memory document, with its ETag rules: past 1 KB the CDN
// compresses what get reads and marks the ETag weak, put only matches the strong one. Each put yields
// first, so writers that read the same version really race
function memoryBlob () {
  const blob = { doc: null, version: 0, writes: 0, conflicts: 0 }
  blob.get = async () => (blob.doc === null ? null : { statusCode: 200, stream: new Response(blob.doc).body, blob: { etag: `${blob.doc.length > 1024 ? 'W/' : ''}"${blob.version}"` } })
  blob.put = async (pathname, body, options) => {
    await new Promise(resolve => setImmediate(resolve))
    if (options.ifMatch && options.ifMatch !== `"${blob.version}"`) { blob.conflicts++; throw new BlobPreconditionFailedError() }
    if (!options.allowOverwrite && blob.doc !== null) { blob.conflicts++; throw new Error('This blob already exists, use allowOverwrite') }
    blob.doc = body
    blob.version++
    blob.writes++
  }
  return blob
}

// a SafeOp-style proposal signed by its proposer: the signature travels in the user operation
// after 12 bytes of validity window, and owners sign the proposal id itself
function proposalBy (wallet, proposalId) {
  const signature = wallet.signingKey.sign(proposalId).serialized
  return { userOperation: { sender: wallet.address, signature: '0x' + '00'.repeat(12) + signature.slice(2) } }
}

test('the Blob store keeps every confirmation when owners confirm at the same time on several instances', async () => {
  const owners = [0, 1, 2, 3].map(i => new Wallet(HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${i}`).privateKey))
  const blob = memoryBlob()
  // one store and one coordinator per instance, all on the same document
  const instance = () => new LocalCoordinator({ store: new SafeBlobStore('safe/arbitrum.mixed.json', { blob }), owners: owners.map(o => o.address) })
  const proposalId = hexlify(randomBytes(32))

  await instance().submitProposal(proposalId, proposalBy(owners[0], proposalId))
  await Promise.all(owners.slice(1).map(o => instance().confirmProposal(proposalId, o.signingKey.sign(proposalId).serialized)))

  const record = await instance().getProposal(proposalId)
  assert.deepEqual(record.confirmations.map(c => c.owner).sort(), owners.map(o => o.address).sort(), 'no confirmation lost')
  assert.ok(blob.conflicts > 0, 'the writes did race, and were retried')

  // a second document created by two instances at once: one creates, the other reapplies on top
  const other = memoryBlob()
  const ids = [hexlify(randomBytes(32)), hexlify(randomBytes(32))]
  await Promise.all(ids.map(id => new LocalCoordinator({ store: new SafeBlobStore('safe/x.json', { blob: other }) }).submitProposal(id, proposalBy(owners[0], id))))
  const both = await new SafeBlobStore('safe/x.json', { blob: other }).read()
  assert.deepEqual(Object.keys(both.proposals).sort(), [...ids].sort())
  assert.equal(other.conflicts, 1)
})

test('a document large enough to be compressed, so read with a weak ETag, is still written at the first attempt', async () => {
  const blob = memoryBlob()
  const store = new SafeBlobStore('safe/z.json', { blob })
  await store.set('0x01', { note: 'x'.repeat(2000) })
  assert.match((await blob.get()).blob.etag, /^W\//)
  await store.set('0x02', { note: 'second' })
  assert.deepEqual(Object.keys((await store.read()).proposals), ['0x01', '0x02'])
  assert.equal(blob.conflicts, 0)
})

test('a Blob store that cannot win after five attempts says so instead of dropping the write', async () => {
  const blob = memoryBlob()
  blob.put = async () => { throw new BlobPreconditionFailedError() }
  await assert.rejects(new SafeBlobStore('safe/y.json', { blob }).write(d => { d.safe = { address: '0x' } }), BlobPreconditionFailedError)
})

test('HIDDEN_SIGNERS keeps a provider out of the registry: not built, not listed', async () => {
  const { buildRegistry } = await import('../server/registry.js')
  const before = process.env.HIDDEN_SIGNERS
  try {
    delete process.env.HIDDEN_SIGNERS
    assert.deepEqual([...buildRegistry().keys()], ['turnkey', 'dfns', 'openfort', 'fireblocks'])
    process.env.HIDDEN_SIGNERS = 'dfns, fireblocks'
    assert.deepEqual([...buildRegistry().keys()], ['turnkey', 'openfort'])
  } finally {
    if (before === undefined) delete process.env.HIDDEN_SIGNERS
    else process.env.HIDDEN_SIGNERS = before
  }
})

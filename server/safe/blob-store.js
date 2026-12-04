// The Safe store of a deployment: the same document as SafeFileStore, kept as a private Vercel Blob.
// Reads skip the cache so a confirmation written by another instance is seen at once; writes are
// conditional on the ETag read, and a write that lost the race reads again and reapplies its change.
import { BlobPreconditionFailedError, get as blobGet, put as blobPut } from '@vercel/blob'
import { parse, stringify } from '../../src/lib/json.js'
import { EMPTY, putRecord, recordOf } from './store.js'

const ATTEMPTS = 5

export default class SafeBlobStore {
  // blob: { get, put } of @vercel/blob, replaceable in tests
  constructor (pathname, { blob = { get: blobGet, put: blobPut } } = {}) {
    this.pathname = pathname
    this._blob = blob
  }

  async _load () {
    const result = await this._blob.get(this.pathname, { access: 'private', useCache: false })
    if (!result || result.statusCode !== 200) return { data: structuredClone(EMPTY), etag: null }
    const text = await new Response(result.stream).text()
    // past about 1 KB the CDN compresses the answer and marks its ETag weak, W/"…", which a conditional
    // write never matches; the value inside is the stored document's own ETag
    return { data: { ...structuredClone(EMPTY), ...parse(text) }, etag: result.blob.etag.replace(/^W\//, '') }
  }

  async read () {
    return (await this._load()).data
  }

  // change may run more than once, on fresh data each time: it must only assign
  async write (change) {
    for (let attempt = 1; ; attempt++) {
      const { data, etag } = await this._load()
      change(data)
      try {
        await this._blob.put(this.pathname, stringify(data) + '\n', {
          access: 'private',
          contentType: 'application/json',
          addRandomSuffix: false,
          // the first write creates the document and must not replace one created meanwhile
          ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false })
        })
        return data
      } catch (e) {
        if (attempt < ATTEMPTS && lostRace(e)) continue
        throw e
      }
    }
  }

  async get (key) {
    return recordOf(await this.read(), key)
  }

  async set (key, value) {
    await this.write(d => putRecord(d, key, value))
  }

  async update (key, fn) {
    let next
    await this.write(d => { next = fn(recordOf(d, key)); putRecord(d, key, next) })
    return next
  }
}

// another instance wrote first: the ETag moved, or the document now exists
const lostRace = (e) => e instanceof BlobPreconditionFailedError || e?.name === 'BlobPreconditionFailedError' || /already exists/i.test(e?.message ?? '')

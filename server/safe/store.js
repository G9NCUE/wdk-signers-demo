// One JSON document per network and configuration for the Safe and its proposals:
// `{ safe, proposals, messages }`. Two homes with the same interface, all async:
// - SafeFileStore, a file under .safe/ for the local service, written whole through a temporary
//   file so a crash mid-write leaves the previous version;
// - SafeBlobStore (blob-store.js), a private Vercel Blob for a deployment, where every request may
//   land on another instance.
// `update(key, fn)` is the coordinator's read-modify-write of one proposal or message ("msg:<id>"):
// fn gets the current record (or undefined) and returns the new one, in one write.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parse, stringify } from '../../src/lib/json.js'

export const EMPTY = { safe: null, proposals: {}, messages: {} }

// where a key lives in the document, shared by both stores
export const recordOf = (data, key) => (key.startsWith('msg:') ? data.messages[key.slice(4)] : data.proposals[key])
export function putRecord (data, key, value) {
  if (key.startsWith('msg:')) data.messages[key.slice(4)] = value
  else data.proposals[key] = value
}

export default class SafeFileStore {
  constructor (file) {
    this.file = file
    this._data = null
  }

  _load () {
    if (!this._data) {
      try {
        this._data = { ...structuredClone(EMPTY), ...parse(readFileSync(this.file, 'utf8')) }
      } catch (e) {
        if (e.code !== 'ENOENT') throw e
        this._data = structuredClone(EMPTY)
      }
    }
    return this._data
  }

  async read () {
    return this._load()
  }

  async write (change) {
    const data = this._load()
    change(data)
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, stringify(data) + '\n')
    renameSync(tmp, this.file)
    return data
  }

  async get (key) {
    return recordOf(this._load(), key)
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

// What every route of the service shares: JSON bodies with bigints, and two refusals. A POST must
// say it carries JSON, and a request that names a browser origin must come from the page itself:
// the service signs with real keys, a page from elsewhere gets nothing, not even a derive.
import { parse, stringify } from '../src/lib/json.js'

export class BadRequest extends Error {}

export async function readJson (c) {
  const type = c.req.header('content-type') || ''
  if (!type.startsWith('application/json')) throw new BadRequest('expected an application/json body')
  const text = await c.req.text()
  try {
    return text ? parse(text) : {}
  } catch {
    throw new BadRequest('malformed JSON body')
  }
}

export const json = (c, value, status = 200) => c.body(stringify(value), status, { 'content-type': 'application/json' })

export const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

// The page's own origin is always served: on a deployment the page and the service share a host.
// Local origins are served too when `local` is set, for Vite on 5173 proxying to the service on 8787.
export const sameOrigin = ({ local = true } = {}) => async (c, next) => {
  const origin = c.req.header('origin')
  if (origin && !(local && LOCAL_ORIGIN.test(origin)) && hostOf(origin) !== (c.req.header('x-forwarded-host') || c.req.header('host'))) {
    return c.json({ error: 'the signer service answers its own page only' }, 403)
  }
  await next()
}

function hostOf (origin) {
  try { return new URL(origin).host } catch { return null }
}

// a provider's reason for being unavailable, without the local paths a readFileSync error carries
export const publicReason = (reason) => (reason ? reason.replace(/'?\/[^\s']+\/[^\s']*'?/g, 'a local file') : reason)

// what a failed operation says. An SDK can hide the real failure in a generic one: Openfort answers
// "Something went wrong. Please contact support" to a malformed wallet secret, the reason is its cause
export function failure (e) {
  const cause = e.cause?.message?.trim().split('\n')[0]
  return cause && !e.message.includes(cause) ? `${e.message} (${cause})` : e.message
}

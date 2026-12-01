// The passcode in front of a deployment. The service signs with real keys on mainnet and the page
// bundle can carry the demo seed, so on Vercel nothing is served until the visitor has given the
// passcode (DEMO_PASSCODE): the routing middleware (middleware.js) checks every request, the service
// checks its own routes again. The session is a cookie holding an expiry and its HMAC under the
// passcode, so changing the passcode signs everybody out. Web Crypto only: runs in the middleware
// and in the function alike.
export const COOKIE = 'wdk_demo'
export const LOGIN_PATH = '/__passcode'
const DAYS = 30
const encoder = new TextEncoder()

async function mac (secret, text) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// compares in time independent of where the strings differ
function same (a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function issue (passcode, now = Date.now()) {
  const expires = now + DAYS * 86_400_000
  return `${expires}.${await mac(passcode, `session:${expires}`)}`
}

export async function valid (token, passcode, now = Date.now()) {
  const [expires, signature] = String(token ?? '').split('.')
  if (!/^\d+$/.test(expires ?? '') || Number(expires) < now) return false
  return same(signature, await mac(passcode, `session:${expires}`))
}

// the submitted passcode against the real one, both through the MAC so the comparison has a fixed length
export async function matches (submitted, passcode) {
  return same(await mac(passcode, `passcode:${submitted ?? ''}`), await mac(passcode, `passcode:${passcode}`))
}

export function cookieValue (header, name = COOKIE) {
  for (const part of String(header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}

export const allowed = (request, passcode) => valid(cookieValue(request.headers.get('cookie')), passcode)

export const sessionCookie = (token) => `${COOKIE}=${token}; Path=/; Max-Age=${DAYS * 86_400}; HttpOnly; Secure; SameSite=Lax`

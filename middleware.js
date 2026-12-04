// Vercel Routing Middleware: the passcode gate of server/gate.js in front of the whole deployment,
// page, bundle and service alike. Without DEMO_PASSCODE it lets everything through (a deployment
// nobody gated); local development never runs it.
import { next } from '@vercel/functions'
import { LOGIN_PATH, allowed, issue, matches, sessionCookie } from './server/gate.js'

// what the passcode page itself needs: the fonts, the logo and the icons (which the Vercel dashboard
// reads too), nothing that carries the app
const OPEN = [/^\/assets\/fonts\//, /^\/assets\/wdk-logo\.svg$/, /^\/favicon\.(ico|svg)$/, /^\/apple-touch-icon\.png$/]

export default async function middleware (request) {
  const passcode = process.env.DEMO_PASSCODE
  if (!passcode) return next()
  const url = new URL(request.url)
  if (OPEN.some(re => re.test(url.pathname))) return next()

  if (url.pathname === LOGIN_PATH && request.method === 'POST') {
    const form = await request.formData().catch(() => null)
    const back = safePath(form?.get('next'))
    if (!(await matches(form?.get('passcode'), passcode))) return page(back, 'That is not the passcode.', 401)
    return new Response(null, { status: 303, headers: { location: back, 'set-cookie': sessionCookie(await issue(passcode)), 'cache-control': 'no-store' } })
  }

  if (await allowed(request, passcode)) return next()
  if (url.pathname.startsWith('/api/')) return Response.json({ error: 'passcode required' }, { status: 401, headers: { 'cache-control': 'no-store' } })
  return page(url.pathname === LOGIN_PATH ? '/' : url.pathname + url.search, null, 401)
}

// only a path of this site, never another origin
function safePath (value) {
  const s = typeof value === 'string' ? value : '/'
  return s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\') ? s : '/'
}

const escape = (s) => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))

function page (back, error, status) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>WDK signers demo</title>
<style>
@font-face { font-family: "Inter"; font-weight: 400 700; font-display: swap; src: url("/assets/fonts/Inter-latin.woff2") format("woff2"); }
@font-face { font-family: "Space Grotesk"; font-weight: 500 700; font-display: swap; src: url("/assets/fonts/Space-Grotesk-latin.woff2") format("woff2"); }
@font-face { font-family: "Inconsolata"; font-weight: 400 700; font-display: swap; src: url("/assets/fonts/Inconsolata-latin.woff2") format("woff2"); }
:root { color-scheme: dark; --bg: hsl(40 12% 5%); --surface: hsl(30 8% 9%); --card: hsl(24 7% 14%); --ink: #fff; --secondary: hsl(37 10% 65%); --muted: hsl(38 8% 41%); --line: hsl(30 10% 15%); --accent: hsl(18 100% 50%); --accent-hover: hsl(18 100% 45%); --error: hsl(0 100% 64%); }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--ink); font: 15px/20px Inter, ui-sans-serif, system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
main { width: min(380px, calc(100vw - 32px)); background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 28px; }
.brand { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; }
.brand img { width: 28px; height: 28px; }
.eyebrow { font: 600 11px/14px Inconsolata, ui-monospace, monospace; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
h1 { font: 600 22px/28px "Space Grotesk", Inter, sans-serif; margin: 2px 0 0; }
p { color: var(--secondary); margin: 0 0 18px; }
label { display: block; margin-bottom: 6px; }
input { width: 100%; padding: 10px 12px; background: var(--card); color: var(--ink); border: 1px solid var(--line); border-radius: 6px; font: inherit; }
input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
button { margin-top: 14px; width: 100%; padding: 10px 12px; border: 0; border-radius: 5px; background: var(--accent); color: #000; font: 600 15px/20px Inter, sans-serif; cursor: pointer; }
button:hover { background: var(--accent-hover); }
.error { color: var(--error); margin: 12px 0 0; }
</style>
</head>
<body>
<main>
  <div class="brand"><img src="/assets/wdk-logo.svg" alt=""><div><div class="eyebrow">Tether WDK</div><h1>Signers demo</h1></div></div>
  <p>This demo signs with real keys. Enter the passcode you were given.</p>
  <form method="post" action="${LOGIN_PATH}">
    <label class="eyebrow" for="passcode">Passcode</label>
    <input id="passcode" name="passcode" type="password" autocomplete="current-password" autofocus required>
    <input type="hidden" name="next" value="${escape(back)}">
    <button type="submit">Open the demo</button>
    ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ''}
  </form>
</main>
</body>
</html>`
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}

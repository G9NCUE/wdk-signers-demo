// The signer service as one Vercel Function: vercel.json sends every /api/* request here and the
// Hono app routes it on the original path. Differences from the local service (server/index.js):
// the Safe store is a private Vercel Blob (BLOB_READ_WRITE_TOKEN, set when a Blob store is connected
// to the project), the page and the service share an origin, and the passcode is checked again.
import { buildRegistry } from '../server/registry.js'
import { createApp } from '../server/app.js'
import SafeBlobStore from '../server/safe/blob-store.js'

const app = createApp(buildRegistry(), {
  safeStore: (key) => new SafeBlobStore(`safe/${key}.json`),
  passcode: process.env.DEMO_PASSCODE || null,
  localOrigins: false
})

export default { fetch: (request) => app.fetch(request) }

import { USER_AGENT } from '../../src/userAgent.ts'
import { GALNET_URL } from '../../src/galnet.ts'

// Checks that the services we depend on accept requests from Cloudflare's network.
// Sends no credentials: DeepL answering 403 still proves it is reachable.
const CHECKS = [
  { name: 'Galnet', url: GALNET_URL, expected: 200 },
  { name: 'Discord', url: 'https://discord.com/api/v10/gateway', expected: 200 },
  { name: 'DeepL', url: 'https://api-free.deepl.com/v2/usage', expected: 403 },
]

export default {
  async fetch() {
    const results = await Promise.all(
      CHECKS.map(async ({ name, url, expected }) => {
        const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
        const body = (await response.text()).slice(0, 120)
        return { name, ok: response.status === expected, status: response.status, body }
      })
    )
    return Response.json(results)
  },
} satisfies ExportedHandler

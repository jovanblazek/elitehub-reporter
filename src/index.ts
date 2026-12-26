import { processDeliveries } from './deliveries.ts'
import { handleInteraction } from './interactions.ts'
import { checkForNews } from './news.ts'
import type { Delivery } from './types.ts'

export default {
  /** Slash commands, sent by Discord over HTTP. */
  async fetch(request, env) {
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } })
    }
    return handleInteraction(request, env)
  },

  /** Looks for new articles and queues one delivery per subscribed server. */
  async scheduled(_controller, env) {
    await checkForNews(env)
  },

  /** Sends the queued deliveries to Discord. */
  async queue(batch, env) {
    await processDeliveries(batch, env)
  },
} satisfies ExportedHandler<Env, Delivery>

import { processDeliveries } from './deliveries.ts'
import { handleInteraction } from './interactions.ts'
import { checkForNews } from './news.ts'
import type { Delivery } from './types.ts'

export default {
  fetch: handleInteraction,
  scheduled: (_controller, env) => checkForNews(env),
  queue: processDeliveries,
} satisfies ExportedHandler<Env, Delivery>

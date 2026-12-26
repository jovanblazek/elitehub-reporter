import {
  getGuildIds,
  getKnownGalnetIds,
  getPendingArticles,
  markQueued,
  saveArticles,
} from './db.ts'
import { fetchGalnetArticles } from './galnet.ts'
import { translateToCzech } from './translator.ts'
import type { Delivery } from './types.ts'

// Older articles we have never seen are not news, e.g. on a fresh database
const MAX_ARTICLE_AGE_MS = 7 * 24 * 60 * 60 * 1000
// Queues accept at most 100 messages per sendBatch call
const SEND_BATCH_LIMIT = 100

const saveNewArticles = async (env: Env) => {
  const oldestAllowed = Date.now() - MAX_ARTICLE_AGE_MS
  const recent = (await fetchGalnetArticles()).filter(
    ({ publishedAt }) => Date.parse(publishedAt) >= oldestAllowed
  )
  const known = await getKnownGalnetIds(
    env.DB,
    recent.map(({ galnetId }) => galnetId)
  )

  for (const article of recent.filter(({ galnetId }) => !known.has(galnetId))) {
    await saveArticles(env.DB, [article, await translateToCzech(article, env.DEEPL_API_KEY)])
    console.log(`Saved article ${article.galnetId}`)
  }
}

const queuePendingArticles = async (env: Env) => {
  for (const article of await getPendingArticles(env.DB)) {
    const guildIds = await getGuildIds(env.DB, article.language)
    for (let i = 0; i < guildIds.length; i += SEND_BATCH_LIMIT) {
      await env.DELIVERIES.sendBatch(
        guildIds.slice(i, i + SEND_BATCH_LIMIT).map((guildId) => ({
          body: { guildId, galnetId: article.galnetId } satisfies Delivery,
        }))
      )
    }
    // Only now: if anything above throws, the next cron run picks the article up again
    await markQueued(env.DB, article)
    console.log(`Queued ${article.galnetId} (${article.language}) for ${guildIds.length} servers`)
  }
}

export const checkForNews = async (env: Env) => {
  try {
    await saveNewArticles(env)
  } finally {
    // Articles left over from an earlier run must go out even if Galnet is down
    await queuePendingArticles(env)
  }
}

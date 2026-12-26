import type { Article, Delivery, Language } from './types.ts'

const ARTICLE_COLUMNS = `
  a.galnet_id AS galnetId, a.language, a.published_at AS publishedAt,
  a.title, a.content, a.image_name AS imageName`

export const upsertSubscriber = (
  db: D1Database,
  guildId: string,
  channelId: string,
  language: Language
) =>
  db
    .prepare(
      `INSERT INTO subscribers (guild_id, channel_id, language) VALUES (?, ?, ?)
       ON CONFLICT (guild_id) DO UPDATE
       SET channel_id = excluded.channel_id, language = excluded.language`
    )
    .bind(guildId, channelId, language)
    .run()

export const deleteSubscriber = async (db: D1Database, guildId: string) => {
  const { meta } = await db
    .prepare('DELETE FROM subscribers WHERE guild_id = ?')
    .bind(guildId)
    .run()
  return meta.changes > 0
}

/** Matches the channel too, so a server that has just moved to a new channel is kept. */
export const deleteUnreachableSubscriber = (db: D1Database, guildId: string, channelId: string) =>
  db
    .prepare('DELETE FROM subscribers WHERE guild_id = ? AND channel_id = ?')
    .bind(guildId, channelId)
    .run()

export const getGuildIds = async (db: D1Database, language: Language) => {
  const { results } = await db
    .prepare('SELECT guild_id AS guildId FROM subscribers WHERE language = ?')
    .bind(language)
    .all<{ guildId: string }>()
  return results.map(({ guildId }) => guildId)
}

export const getKnownGalnetIds = async (db: D1Database, galnetIds: string[]) => {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT galnet_id AS galnetId FROM articles
       WHERE galnet_id IN (SELECT value FROM json_each(?))`
    )
    .bind(JSON.stringify(galnetIds))
    .all<{ galnetId: string }>()
  return new Set(results.map(({ galnetId }) => galnetId))
}

/** Saves all language versions of an article atomically. */
export const saveArticles = (db: D1Database, articles: Article[]) => {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO articles
       (galnet_id, language, published_at, title, content, image_name)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
  return db.batch(
    articles.map(({ galnetId, language, publishedAt, title, content, imageName }) =>
      insert.bind(galnetId, language, publishedAt, title, content, imageName)
    )
  )
}

export const getPendingArticles = async (db: D1Database) => {
  const { results } = await db
    .prepare(
      `SELECT ${ARTICLE_COLUMNS} FROM articles a
       WHERE a.queued_at IS NULL ORDER BY a.published_at`
    )
    .all<Article>()
  return results
}

export const markQueued = (db: D1Database, { galnetId, language }: Article) =>
  db
    .prepare('UPDATE articles SET queued_at = ? WHERE galnet_id = ? AND language = ?')
    .bind(new Date().toISOString(), galnetId, language)
    .run()

/** Null when the server has unsubscribed since the delivery was queued. */
export const getDeliveryContent = (db: D1Database, { guildId, galnetId }: Delivery) =>
  db
    .prepare(
      `SELECT s.channel_id AS channelId, ${ARTICLE_COLUMNS}
       FROM subscribers s JOIN articles a ON a.language = s.language
       WHERE s.guild_id = ? AND a.galnet_id = ?`
    )
    .bind(guildId, galnetId)
    .first<Article & { channelId: string }>()

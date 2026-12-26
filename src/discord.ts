import type { APIEmbed, RESTPostAPIChannelMessageJSONBody } from 'discord-api-types/v10'
import type { Article } from './types.ts'
import { USER_AGENT } from './userAgent.ts'

const DISCORD_API = 'https://discord.com/api/v10'

const TITLE_LIMIT = 256
const DESCRIPTION_LIMIT = 4096
const NONCE_LIMIT = 25

const UNKNOWN_CHANNEL = 10003
const MISSING_ACCESS = 50001

export type SendResult =
  | { type: 'sent' }
  /** The channel is gone or the bot can no longer see it. */
  | { type: 'unreachable' }
  /** Discord will never accept this message; retrying is pointless. */
  | { type: 'rejected'; reason: string }
  | { type: 'retry'; reason: string; delaySeconds?: number }

const truncate = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text

export const createEmbed = (article: Article): APIEmbed => ({
  title: truncate(article.title, TITLE_LIMIT),
  description: truncate(article.content, DESCRIPTION_LIMIT),
  color: 0xfb9227,
  url: `https://community.elitedangerous.com/galnet/uid/${article.galnetId}`,
  ...(article.imageName && {
    image: {
      url: `https://hosting.zaonce.net/elite-dangerous/galnet/${article.imageName}.png`,
    },
  }),
  timestamp: article.publishedAt,
  footer: {
    text: 'Galnet',
    icon_url:
      'https://raw.githubusercontent.com/jovanblazek/ED-Reporter/main/assets/reporter-logo.png',
  },
})

/** Nonces are unique per bot, not per channel, so both ids have to be part of it. */
const createNonce = async (channelId: string, galnetId: string) => {
  const data = new TextEncoder().encode(`${channelId}:${galnetId}`)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return digest.toHex().slice(0, NONCE_LIMIT)
}

/** The body is not JSON when the error comes from a proxy in front of Discord. */
const parseError = (body: string): { code?: number; retryAfter?: number } => {
  let error: unknown
  try {
    error = JSON.parse(body)
  } catch {
    return {}
  }
  if (typeof error !== 'object' || error === null) {
    return {}
  }
  return {
    ...('code' in error && typeof error.code === 'number' && { code: error.code }),
    ...('retry_after' in error &&
      typeof error.retry_after === 'number' && { retryAfter: error.retry_after }),
  }
}

export const sendArticle = async (
  token: string,
  channelId: string,
  article: Article
): Promise<SendResult> => {
  const response = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({
      embeds: [createEmbed(article)],
      // The queue may deliver twice: Discord drops a repeat sent within a few minutes
      nonce: await createNonce(channelId, article.galnetId),
      enforce_nonce: true,
    } satisfies RESTPostAPIChannelMessageJSONBody),
  })

  if (response.ok) {
    await response.body?.cancel()
    return { type: 'sent' }
  }

  const body = await response.text()
  const error = parseError(body)
  const reason = `Discord responded with ${response.status}: ${body.slice(0, 300)}`

  if (response.status === 429) {
    const seconds = error.retryAfter ?? Number(response.headers.get('Retry-After'))
    return { type: 'retry', reason, ...(seconds > 0 && { delaySeconds: Math.ceil(seconds) }) }
  }
  if (error.code === UNKNOWN_CHANNEL || error.code === MISSING_ACCESS) {
    return { type: 'unreachable' }
  }
  // Other client errors are permanent only if Discord itself reported them.
  // 401 means our token is wrong, which is fixable without losing the news.
  if (response.status < 500 && response.status !== 401 && error.code !== undefined) {
    return { type: 'rejected', reason }
  }
  return { type: 'retry', reason }
}

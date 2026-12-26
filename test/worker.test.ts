import {
  applyD1Migrations,
  createExecutionContext,
  createMessageBatch,
  type D1Migration,
  getQueueResult,
  reset,
} from 'cloudflare:test'
import { env as baseEnv } from 'cloudflare:workers'
import type { RESTPostAPIChannelMessageJSONBody } from 'discord-api-types/v10'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { processDeliveries } from '../src/deliveries.ts'
import { createEmbed } from '../src/discord.ts'
import worker from '../src/index.ts'
import { checkForNews } from '../src/news.ts'
import type { Article, Delivery } from '../src/types.ts'

const DISCORD = 'https://discord.com/'
const DEEPL = 'https://api-free.deepl.com/'
const GALNET = 'https://cms.zaonce.net/'

const fetchMock = vi.fn<typeof fetch>()
const sendBatch = vi.fn<(messages: Iterable<MessageSendRequest<Delivery>>) => Promise<void>>()
let env: Env
let keys: CryptoKeyPair

const galnetArticle = (id: string, publishedAt = new Date().toISOString()) => ({
  attributes: {
    title: `Title ${id}`,
    published_at: publishedAt,
    field_galnet_guid: id,
    field_galnet_image: 'NewsImage',
    body: { value: `Body ${id}` },
  },
})

const urlOf = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : input.toString()

/** Answers requests by URL prefix; anything unexpected fails the test. */
const mockFetch = (routes: Record<string, () => Response>) =>
  fetchMock.mockImplementation(async (input) => {
    const url = urlOf(input)
    const route = Object.keys(routes).find((prefix) => url.startsWith(prefix))
    if (!route) throw new Error(`Unexpected request to ${url}`)
    return routes[route]!()
  })

const mockNews = (...articles: ReturnType<typeof galnetArticle>[]) =>
  mockFetch({
    [GALNET]: () => Response.json({ data: articles }),
    [DEEPL]: () => Response.json({ translations: [{ text: 'Titulek' }, { text: 'Text' }] }),
  })

const callsTo = (prefix: string) =>
  fetchMock.mock.calls.filter(([input]) => urlOf(input).startsWith(prefix))

const addSubscriber = (guildId: string, language = 'ENGLISH') =>
  env.DB.prepare('INSERT INTO subscribers VALUES (?, ?, ?)')
    .bind(guildId, `channel-${guildId}`, language)
    .run()

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>('n'))!

const queued = () => sendBatch.mock.calls.flatMap(([messages]) => [...messages].map((m) => m.body))

const post = async (interaction: unknown, tamper = '') => {
  const body = JSON.stringify(interaction)
  const timestamp = '1700000000'
  const signature = await crypto.subtle.sign(
    'Ed25519',
    keys.privateKey,
    new TextEncoder().encode(timestamp + body)
  )
  const request = new Request('https://worker.test/', {
    method: 'POST',
    headers: {
      'X-Signature-Ed25519': new Uint8Array(signature).toHex(),
      'X-Signature-Timestamp': timestamp,
    },
    body: body + tamper,
  })
  return worker.fetch(request as Parameters<typeof worker.fetch>[0], env)
}

const command = (name: string, options?: unknown[]) => ({
  type: 2,
  guild_id: 'g1',
  data: { type: 1, name, options },
})
const subscribe = (channel: string, language: string) =>
  command('subscribe', [
    { type: 7, name: 'channel', value: channel },
    { type: 3, name: 'language', value: language },
  ])
const reply = async (response: Response) =>
  (await response.json<{ data: { content: string; flags: number } }>()).data

const run = async (guildIds: string[], attempts = 1) => {
  const batch = createMessageBatch<Delivery>(
    'ed-reporter-deliveries',
    guildIds.map((guildId) => ({
      id: guildId,
      timestamp: new Date(),
      attempts,
      body: { guildId, galnetId: 'a' },
    }))
  )
  // getQueueResult does not report delays
  const delays: (number | undefined)[] = []
  for (const message of batch.messages) {
    const retry = message.retry.bind(message)
    message.retry = (options) => {
      delays.push(options?.delaySeconds)
      retry(options)
    }
  }
  await processDeliveries(batch, env)
  const { explicitAcks, retryMessages } = await getQueueResult(batch, createExecutionContext())
  return {
    explicitAcks,
    retries: retryMessages.map(({ msgId }: { msgId: string }) => msgId),
    delays,
  }
}

const discordError = (status: number, body: object) => () => Response.json(body, { status })

beforeEach(async () => {
  keys = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
  const publicKey = (await crypto.subtle.exportKey('raw', keys.publicKey)) as ArrayBuffer
  env = {
    ...baseEnv,
    DISCORD_PUBLIC_KEY: new Uint8Array(publicKey).toHex(),
    DELIVERIES: { sendBatch } as unknown as Queue,
  }
  sendBatch.mockResolvedValue()
  vi.stubGlobal('fetch', fetchMock)
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  const { TEST_MIGRATIONS } = baseEnv as unknown as { TEST_MIGRATIONS: D1Migration[] }
  await applyD1Migrations(env.DB, TEST_MIGRATIONS)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  fetchMock.mockReset()
  sendBatch.mockReset()
  await reset()
})

describe('interactions', () => {
  it('answers a signed ping', async () => {
    const response = await post({ type: 1 })
    expect(await response.json()).toEqual({ type: 1 })
  })

  it('rejects tampered, unsigned and malformed signatures', async () => {
    expect((await post({ type: 1 }, ' ')).status).toBe(401)
    const cases: Record<string, string>[] = [
      {},
      { 'X-Signature-Ed25519': 'not hex', 'X-Signature-Timestamp': '1' },
      { 'X-Signature-Ed25519': 'abcd', 'X-Signature-Timestamp': '1' },
    ]
    for (const headers of cases) {
      const request = new Request('https://worker.test/', { method: 'POST', headers, body: '{}' })
      const response = await worker.fetch(request as Parameters<typeof worker.fetch>[0], env)
      expect(response.status).toBe(401)
    }
  })

  it('subscribes, then updates the same server', async () => {
    expect(await reply(await post(subscribe('c1', 'ENGLISH')))).toEqual({
      content: 'Setup complete! 🥳',
      flags: 64,
    })
    await post(subscribe('c2', 'CZECH'))
    const { results } = await env.DB.prepare('SELECT * FROM subscribers').all()
    expect(results).toEqual([{ guild_id: 'g1', channel_id: 'c2', language: 'CZECH' }])
  })

  it('refuses an unknown language', async () => {
    expect((await reply(await post(subscribe('c1', 'KLINGON')))).content).toContain('error')
    expect(await count('subscribers')).toBe(0)
  })

  it('unsubscribes', async () => {
    await addSubscriber('g1')
    expect((await reply(await post(command('unsubscribe')))).content).toContain('sad to see you go')
    expect((await reply(await post(command('unsubscribe')))).content).toContain('not subscribed')
  })
})

describe('news check', () => {
  it('queues each article once per subscriber', async () => {
    await addSubscriber('en')
    await addSubscriber('cs', 'CZECH')
    // Same timestamp: the old bot could repost one of these
    const now = new Date().toISOString()
    mockNews(galnetArticle('a', now), galnetArticle('b', now))

    await checkForNews(env)
    expect(queued()).toHaveLength(4)
    expect(callsTo(DEEPL)).toHaveLength(2)

    await checkForNews(env)
    expect(queued()).toHaveLength(4)
    expect(callsTo(DEEPL)).toHaveLength(2)
  })

  it('splits large audiences into batches of 100', async () => {
    await env.DB.batch(
      Array.from({ length: 250 }, (_, i) =>
        env.DB.prepare('INSERT INTO subscribers VALUES (?, ?, ?)').bind(`g${i}`, 'c', 'ENGLISH')
      )
    )
    mockNews(galnetArticle('a'))
    await checkForNews(env)
    expect(sendBatch.mock.calls.map(([messages]) => [...messages].length)).toEqual([100, 100, 50])
    expect(new Set(queued().map(({ guildId }) => guildId)).size).toBe(250)
    // Galnet + one translation, however many servers there are
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('identifies itself to Galnet, which rejects requests without a User-Agent', async () => {
    mockNews()
    await checkForNews(env)
    expect(new Headers(callsTo(GALNET)[0]![1]!.headers).get('User-Agent')).toBeTruthy()
  })

  it('ignores old articles it has never seen', async () => {
    await addSubscriber('en')
    mockNews(galnetArticle('old', '2020-01-01T00:00:00+00:00'))
    await checkForNews(env)
    expect(queued()).toEqual([])
  })

  it('retries queueing on the next run, even if Galnet is down by then', async () => {
    await addSubscriber('en')
    mockNews(galnetArticle('a'))
    sendBatch.mockRejectedValueOnce(new Error('queue down'))
    await expect(checkForNews(env)).rejects.toThrow('queue down')

    sendBatch.mockClear()
    mockFetch({ [GALNET]: () => new Response(null, { status: 503 }) })
    await expect(checkForNews(env)).rejects.toThrow('503')
    expect(queued()).toEqual([{ guildId: 'en', galnetId: 'a' }])
  })

  it('falls back to English when DeepL fails', async () => {
    mockFetch({
      [GALNET]: () => Response.json({ data: [galnetArticle('a')] }),
      [DEEPL]: () => new Response('quota exceeded', { status: 456 }),
    })
    await checkForNews(env)
    const title = await env.DB.prepare("SELECT title FROM articles WHERE language = 'CZECH'").first(
      'title'
    )
    expect(title).toBe('Title a')
  })
})

describe('deliveries', () => {
  beforeEach(async () => {
    await env.DB.batch(
      ['ENGLISH', 'CZECH'].map((language) =>
        env.DB.prepare('INSERT INTO articles VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
          'a',
          language,
          '2026-01-01T00:00:00+00:00',
          `${language} title`,
          'content',
          'Image',
          '2026-01-01'
        )
      )
    )
  })

  it("sends the server's language to its channel, with a nonce per channel", async () => {
    await addSubscriber('en')
    await addSubscriber('cs', 'CZECH')
    mockFetch({ [DISCORD]: () => Response.json({}) })

    const { explicitAcks } = await run(['en', 'cs'])
    expect(explicitAcks).toEqual(['en', 'cs'])

    const sent = callsTo(DISCORD).map(([url, init]) => ({
      url,
      body: JSON.parse(init!.body as string) as RESTPostAPIChannelMessageJSONBody,
    }))
    expect(sent[0]!.url).toBe('https://discord.com/api/v10/channels/channel-en/messages')
    expect(sent.map(({ body }) => body.embeds?.[0]?.title)).toEqual([
      'ENGLISH title',
      'CZECH title',
    ])
    expect(sent[0]!.body.enforce_nonce).toBe(true)
    expect(sent[0]!.body.nonce).toHaveLength(25)
    expect(sent[0]!.body.nonce).not.toBe(sent[1]!.body.nonce)
  })

  it('retries only the server that failed', async () => {
    for (const id of ['g1', 'g2', 'g3']) await addSubscriber(id)
    fetchMock.mockImplementation(async (url) =>
      urlOf(url).includes('channel-g2') ? new Response('oops', { status: 502 }) : Response.json({})
    )
    const { explicitAcks, retries, delays } = await run(['g1', 'g2', 'g3'], 3)
    expect(explicitAcks).toEqual(['g1', 'g3'])
    expect(retries).toEqual(['g2'])
    expect(delays).toEqual([120])
  })

  it('waits as long as Discord asks when rate limited', async () => {
    await addSubscriber('g1')
    mockFetch({ [DISCORD]: discordError(429, { retry_after: 41.2 }) })
    expect(await run(['g1'])).toMatchObject({ retries: ['g1'], delays: [42] })
  })

  it('retries when the request itself fails', async () => {
    await addSubscriber('g1')
    fetchMock.mockRejectedValue(new Error('network'))
    expect((await run(['g1'])).retries).toHaveLength(1)
  })

  it.each([
    [404, 10003],
    [403, 50001],
  ])('removes the server on %i with code %i', async (status, code) => {
    await addSubscriber('g1')
    mockFetch({ [DISCORD]: discordError(status, { code }) })
    expect((await run(['g1'])).explicitAcks).toEqual(['g1'])
    expect(await count('subscribers')).toBe(0)
  })

  it('keeps the server when it only lacks permission to post', async () => {
    await addSubscriber('g1')
    mockFetch({ [DISCORD]: discordError(403, { code: 50013 }) })
    expect((await run(['g1'])).explicitAcks).toEqual(['g1'])
    expect(await count('subscribers')).toBe(1)
  })

  it.each([
    ['a bad bot token', discordError(401, { code: 0 })],
    ['a block page', () => new Response('<html>', { status: 403 })],
    ['a JSON body that is not an object', () => new Response('null', { status: 403 })],
  ])('retries and keeps the server on %s', async (_name, response) => {
    await addSubscriber('g1')
    mockFetch({ [DISCORD]: response })
    expect((await run(['g1'])).retries).toHaveLength(1)
    expect(await count('subscribers')).toBe(1)
  })

  it('skips a server that has unsubscribed', async () => {
    expect((await run(['gone'])).explicitAcks).toEqual(['gone'])
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

it('keeps embeds within Discord limits', () => {
  const article: Article = {
    galnetId: 'a',
    language: 'ENGLISH',
    publishedAt: '2026-01-01T00:00:00+00:00',
    title: 't'.repeat(300),
    content: 'c'.repeat(5000),
    imageName: null,
  }
  const embed = createEmbed(article)
  expect(embed.title).toHaveLength(256)
  expect(embed.description).toHaveLength(4096)
  expect(embed).not.toHaveProperty('image')
})

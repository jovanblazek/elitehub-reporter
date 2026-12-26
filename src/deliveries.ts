import { deleteUnreachableSubscriber, getDeliveryContent } from './db.ts'
import { sendArticle } from './discord.ts'
import type { Delivery } from './types.ts'

const MAX_BACKOFF_SECONDS = 60 * 60
// Queues reject delays above 24 hours
const MAX_DELAY_SECONDS = 24 * 60 * 60

/** 30 s, 1 min, 2 min, ... up to an hour. `attempts` starts at 1. */
const backoff = (attempts: number) => Math.min(30 * 2 ** (attempts - 1), MAX_BACKOFF_SECONDS)

const deliver = async (message: Message<Delivery>, env: Env) => {
  const { guildId } = message.body
  const content = await getDeliveryContent(env.DB, message.body)
  if (!content) {
    message.ack()
    return
  }

  const result = await sendArticle(env.BOT_TOKEN, content.channelId, content)
  switch (result.type) {
    case 'sent':
      message.ack()
      break
    case 'unreachable':
      console.log(`Removing server ${guildId}: channel ${content.channelId} is unreachable`)
      await deleteUnreachableSubscriber(env.DB, guildId, content.channelId)
      message.ack()
      break
    case 'rejected':
      console.error(`Giving up on server ${guildId}. ${result.reason}`)
      message.ack()
      break
    case 'retry':
      console.warn(`Attempt ${message.attempts} for server ${guildId} failed. ${result.reason}`)
      message.retry({
        delaySeconds: Math.min(result.delaySeconds ?? backoff(message.attempts), MAX_DELAY_SECONDS),
      })
      break
  }
}

export const processDeliveries = async (batch: MessageBatch<Delivery>, env: Env) => {
  // One at a time, to go easy on Discord's rate limits
  for (const message of batch.messages) {
    try {
      await deliver(message, env)
    } catch (error) {
      console.error(`Delivery to server ${message.body.guildId} failed`, error)
      message.retry({ delaySeconds: backoff(message.attempts) })
    }
  }
}

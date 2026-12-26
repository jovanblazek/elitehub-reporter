import {
  type APIChatInputApplicationCommandInteraction,
  type APIInteraction,
  type APIInteractionResponse,
  ApplicationCommandOptionType,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
} from 'discord-api-types/v10'
import { isChatInputApplicationCommandInteraction } from 'discord-api-types/utils/v10'
import { deleteSubscriber, upsertSubscriber } from './db.ts'
import { isLanguage } from './types.ts'

// Web Crypto throws on any other length instead of returning false
const SIGNATURE_LENGTH = 64

const verifySignature = async (request: Request, body: string, publicKey: string) => {
  const signature = request.headers.get('X-Signature-Ed25519')
  const timestamp = request.headers.get('X-Signature-Timestamp')
  if (!signature || !timestamp) {
    return false
  }

  let signatureBytes: Uint8Array
  try {
    signatureBytes = Uint8Array.fromHex(signature)
  } catch {
    return false
  }
  if (signatureBytes.length !== SIGNATURE_LENGTH) {
    return false
  }
  const key = await crypto.subtle.importKey(
    'raw',
    Uint8Array.fromHex(publicKey),
    'Ed25519',
    false,
    ['verify']
  )
  return crypto.subtle.verify(
    'Ed25519',
    key,
    signatureBytes,
    new TextEncoder().encode(timestamp + body)
  )
}

const subscribe = async (interaction: APIChatInputApplicationCommandInteraction, env: Env) => {
  const options = interaction.data.options ?? []
  const channel = options.find(({ name }) => name === 'channel')
  const language = options.find(({ name }) => name === 'language')
  if (
    !interaction.guild_id ||
    channel?.type !== ApplicationCommandOptionType.Channel ||
    language?.type !== ApplicationCommandOptionType.String ||
    !isLanguage(language.value)
  ) {
    return 'There was an error 😔'
  }
  await upsertSubscriber(env.DB, interaction.guild_id, channel.value, language.value)
  return 'Setup complete! 🥳'
}

const unsubscribe = async (interaction: APIChatInputApplicationCommandInteraction, env: Env) => {
  if (!interaction.guild_id) {
    return 'There was an error 😔'
  }
  return (await deleteSubscriber(env.DB, interaction.guild_id))
    ? 'We are sad to see you go 😔'
    : 'You are not subscribed to the news 🤔'
}

const runCommand = async (interaction: APIChatInputApplicationCommandInteraction, env: Env) => {
  try {
    switch (interaction.data.name) {
      case 'subscribe':
        return await subscribe(interaction, env)
      case 'unsubscribe':
        return await unsubscribe(interaction, env)
      default:
        return 'Unknown command 🤔'
    }
  } catch (error) {
    console.error('Error while handling command', error)
    return 'Something went wrong 😔'
  }
}

const respond = (response: APIInteractionResponse) => Response.json(response)

export const handleInteraction = async (request: Request, env: Env) => {
  const body = await request.text()
  if (!(await verifySignature(request, body, env.DISCORD_PUBLIC_KEY))) {
    return new Response('Invalid request signature', { status: 401 })
  }

  // The signature proves that this comes from Discord
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const interaction = JSON.parse(body) as APIInteraction
  if (interaction.type === InteractionType.Ping) {
    return respond({ type: InteractionResponseType.Pong })
  }
  if (
    interaction.type === InteractionType.ApplicationCommand &&
    isChatInputApplicationCommandInteraction(interaction)
  ) {
    return respond({
      type: InteractionResponseType.ChannelMessageWithSource,
      data: {
        content: await runCommand(interaction, env),
        flags: MessageFlags.Ephemeral,
      },
    })
  }
  return new Response('Unsupported interaction', { status: 400 })
}

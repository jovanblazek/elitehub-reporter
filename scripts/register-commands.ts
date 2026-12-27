import { COMMANDS } from '../src/commands.ts'
import { DISCORD_API } from '../src/discord.ts'
import { USER_AGENT } from '../src/userAgent.ts'

const { APP_ID, BOT_TOKEN, TESTING_GUILD_ID } = process.env
const target = process.argv[2]

if (target !== 'dev' && target !== 'prod') {
  throw new Error('Usage: register-commands.ts <dev|prod>')
}
if (!APP_ID || !BOT_TOKEN || (target === 'dev' && !TESTING_GUILD_ID)) {
  throw new Error('APP_ID, BOT_TOKEN and (for dev) TESTING_GUILD_ID must be set in .env')
}

const scope = target === 'dev' ? `/guilds/${TESTING_GUILD_ID}` : ''
const response = await fetch(`${DISCORD_API}/applications/${APP_ID}${scope}/commands`, {
  method: 'PUT',
  headers: {
    Authorization: `Bot ${BOT_TOKEN}`,
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
  },
  body: JSON.stringify(COMMANDS),
})
if (!response.ok) {
  throw new Error(`Discord responded with ${response.status}: ${await response.text()}`)
}
console.log(`Registered ${COMMANDS.length} commands (${target})`)

// Workers send no User-Agent by default. Galnet answers 403 without one, and Discord
// requires this exact format.
export const USER_AGENT = 'DiscordBot (https://workers.cloudflare.com, 2.0)'

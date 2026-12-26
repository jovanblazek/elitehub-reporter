import {
  ApplicationCommandOptionType,
  InteractionContextType,
  PermissionFlagsBits,
  type RESTPutAPIApplicationCommandsJSONBody,
} from 'discord-api-types/v10'
import { LANGUAGES } from './types.ts'

const GUILD_ADMIN_ONLY = {
  contexts: [InteractionContextType.Guild],
  default_member_permissions: PermissionFlagsBits.Administrator.toString(),
}

export const COMMANDS: RESTPutAPIApplicationCommandsJSONBody = [
  {
    name: 'subscribe',
    description: 'Subscribe to the Galnet news',
    ...GUILD_ADMIN_ONLY,
    options: [
      {
        type: ApplicationCommandOptionType.Channel,
        name: 'channel',
        description: 'The channel to send the news to',
        required: true,
      },
      {
        type: ApplicationCommandOptionType.String,
        name: 'language',
        description: 'Language',
        required: true,
        choices: LANGUAGES.map((language) => ({ name: language, value: language })),
      },
    ],
  },
  {
    name: 'unsubscribe',
    description: 'Unsubscribe from the Galnet news',
    ...GUILD_ADMIN_ONLY,
  },
]

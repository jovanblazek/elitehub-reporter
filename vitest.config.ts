import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // CommonJS package: bundle it like Wrangler does, or its enums are undefined
    deps: {
      optimizer: {
        ssr: { enabled: true, include: ['discord-api-types/v10', 'discord-api-types/utils/v10'] },
      },
    },
  },
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations('./migrations'),
          BOT_TOKEN: 'test-token',
          DEEPL_API_KEY: 'test-key:fx',
          DISCORD_PUBLIC_KEY: 'replaced in tests',
        },
      },
    })),
  ],
})

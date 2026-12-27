<div align="center">
  <img src="./assets/reporter-logo.png" alt="logo" height="360px" />
  <h1>Elite Dangerous Reporter</h1>
</div>

<div align="center">
  <a href="https://github.com/jovanblazek/ED-Reporter/issues" target="_blank">
    <img src="https://img.shields.io/github/issues/jovanblazek/ED-Reporter" alt="Badge showing the number of open issues"/>
  </a>

  <a href="https://github.com/jovanblazek/ED-Reporter" target="_blank">
    <img src="https://img.shields.io/github/stars/jovanblazek/ED-Reporter" alt="Badge showing the number of project stars"/>
  </a>

  <a href="https://github.com/jovanblazek/ED-Reporter/blob/main/LICENSE" target="_blank">
    <img src="https://img.shields.io/github/license/jovanblazek/ED-Reporter" alt="Badge showing the license type"/>
  </a>
</div>

<div align="center">
  <a href="https://discord.com/oauth2/authorize?client_id=1009109668020367412" target="_blank">
    <img src="./assets/add-to-discord.png" alt="Add to Discord" width="360px" />
  </a>
</div>

## 🎯 What is Reporter?

Reporter is a discord bot that sends new Galnet articles to your server. Bot currently supports
two languages: English and Czech.

1. Add Reporter to your server
2. Setup using the `/subscribe` command, and choose your preferred language and channel
3. Enjoy!
4. To stop the bot from sending messages use the `/unsubscribe` command

Example message:
![Example message](./assets/message.png)

Reporter can be setup just once per server.

## 📡 Commands

| Command       | Description              |
| ------------- | ------------------------ |
| `subscribe`   | Setup/update preferences |
| `unsubscribe` | Remove saved preferences |

## ⚙️ How it works

Reporter runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/) and fits the free plan. One Worker (`src/index.ts`) has three entry points:

- `fetch` answers slash commands, which Discord sends over HTTP
- `scheduled` checks Galnet 15 times a day, translates and saves new articles, and queues one delivery per article and subscribed server
- `queue` sends the deliveries to Discord in batches of 10, and retries only the ones that fail

Subscribers and articles are stored in D1 (SQLite).

## 💻 Development

Requires the Node.js version from `.nvmrc`. It is only used for tooling, the bot itself runs on the Workers runtime.

1. Create an app with a bot on the Discord developer portal
2. Copy `.env.example` to `.env` and fill in the values
3. `npm install`
4. `npm run migrate:dev` to create the local database
5. `npm run dev` to start the Worker on `http://localhost:8787`

Trigger a news check with `curl "http://localhost:8787/__scheduled"`. To use slash commands, expose the port through a tunnel, set its URL as the _Interactions Endpoint URL_ of your development app, and run `npm run register-commands:dev`.

Run `npm test`, `npm run typecheck` and `npm run lint` before pushing.

## 🚀 Deployment

1. `npx wrangler login`
2. `npx wrangler d1 create ed-reporter`, then put the printed `database_id` into `wrangler.jsonc`
3. `npx wrangler queues create ed-reporter-deliveries`
4. `npm run migrate:prod`
5. `npx wrangler secret put <name>` for `BOT_TOKEN`, `DISCORD_PUBLIC_KEY` and `DEEPL_API_KEY`. Accept when asked to create the Worker
6. `npm run deploy`
7. Set the Worker URL as the _Interactions Endpoint URL_ in the Discord developer portal
8. `npm run register-commands:prod`
9. Run `npx wrangler tail` during the next news check (see the cron in `wrangler.jsonc`) to confirm it succeeds

### Migrating from the Postgres version

Stop the old bot first, or both will post the news. Then, between steps 4 and 5 above:

```sh
psql "$POSTGRES_CONNECTION_STRING" -At -f scripts/export-postgres.sql > d1-import.sql
npx wrangler d1 execute DB --remote --file d1-import.sql
```

If `psql` rejects the connection string, remove the `?schema=...` that Prisma adds to it.

Keep the Postgres data until the new version has delivered some news. To roll back:

1. Set `"crons": []` in `wrangler.jsonc` and run `npm run deploy`, or both bots will post the news
2. Clear the _Interactions Endpoint URL_
3. Start the old bot again. It does not know about subscription changes made since the migration, and may repost the latest articles

## 📖 Translations

The bot uses the [DeepL API](https://www.deepl.com/pro-api) to translate Galnet articles. Without a `DEEPL_API_KEY`, or when DeepL fails, Czech subscribers get the English text.

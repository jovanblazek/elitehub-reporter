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

Reporter is a single Rust binary that stores its data in one SQLite file. It keeps a connection to Discord for slash commands, and checks Galnet at startup and then 15 times a day.

A new article is translated, saved, and scheduled for every subscribed server. Servers that Discord could not deliver to are retried every five minutes, also after a restart.

## 💻 Development

Requires stable [Rust](https://rustup.rs) and a C compiler.

1. Create an app with a bot on the Discord developer portal, and add it to a testing server
2. Copy `.env.example` to `.env` and fill in the values
3. Run `set -a; . ./.env; set +a; cargo run`

The bot registers its slash commands when it starts. Data is stored in `reporter.db`, or in the file set by `DATABASE_PATH`.

Run `cargo fmt`, `cargo clippy --all-targets` and `cargo test` before pushing.

## 🚀 Deployment

Build the `Dockerfile` and set the variables from `.env.example`. Two things matter, whatever you deploy with:

- Mount a persistent volume to `/data`, or all subscriptions are lost on redeploy
- Stop the old container before starting the new one, or both may post the same news. Turn off rolling updates if your platform uses them

`docker compose up -d --build` does both, with the variables in `.env`.

## 📖 Translations

The bot uses the [DeepL API](https://www.deepl.com/pro-api) to translate Galnet articles. Without a `DEEPL_API_KEY`, or when DeepL fails, Czech subscribers get the English text.

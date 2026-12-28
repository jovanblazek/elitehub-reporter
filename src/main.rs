mod bot;
mod db;
mod deepl;
mod galnet;
mod news;

use std::{env, net::Ipv6Addr, time::Duration};

use anyhow::{Context, Result};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    signal::unix::{SignalKind, signal},
    time::timeout,
};
use tracing::info;
use twilight_http::Client;

use crate::{db::Db, deepl::DeepL, news::News};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    tracing_subscriber::fmt::init();

    let token = var("BOT_TOKEN").context("BOT_TOKEN is not set")?;
    let database_path = var("DATABASE_PATH").unwrap_or_else(|| "reporter.db".to_owned());
    let db = Db::open(&database_path).with_context(|| format!("Cannot open {database_path}"))?;
    let discord = Client::new(token.clone());
    let news = News {
        db: &db,
        discord: &discord,
        http: reqwest::Client::builder()
            // Galnet answers 403 without a User-Agent
            .user_agent("galnet-discord-bot")
            .timeout(Duration::from_secs(30))
            .build()?,
        galnet_url: galnet::URL.to_owned(),
        deepl: var("DEEPL_API_KEY").map(DeepL::new),
    };

    let mut sigterm = signal(SignalKind::terminate())?;
    let run = async {
        bot::register_commands(&discord)
            .await
            .context("Cannot register commands")?;
        tokio::try_join!(bot::run(token, &discord, &db), news.run(), health_check())?;
        Ok(())
    };
    tokio::select! {
        result = run => result,
        _ = sigterm.recv() => Ok(()),
        _ = tokio::signal::ctrl_c() => Ok(()),
    }
}

/// Empty variables count as unset.
fn var(name: &str) -> Option<String> {
    env::var(name).ok().filter(|value| !value.is_empty())
}

/// Answers every HTTP request on `PORT` with 200, if set.
async fn health_check() -> Result<()> {
    let Some(port) = var("PORT") else {
        return Ok(());
    };
    // Accepts IPv4 too. In the container, "localhost" means IPv6 first.
    let listener = TcpListener::bind((Ipv6Addr::UNSPECIFIED, port.parse()?)).await?;
    info!("Health check is listening on port {port}");
    loop {
        let (mut stream, _) = listener.accept().await?;
        // A client that fails or stalls is not our problem
        let _ = timeout(Duration::from_secs(5), async {
            let _size = stream.read(&mut [0; 1024]).await?;
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
                .await
        })
        .await;
    }
}

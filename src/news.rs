use std::{str::FromStr, time::Duration};

use anyhow::Result;
use chrono::{TimeDelta, Utc};
use croner::Cron;
use tracing::{error, info, warn};
use twilight_http::{
    Client,
    api_error::ApiError,
    error::{Error, ErrorType},
};
use twilight_model::{channel::message::Embed, util::Timestamp};
use twilight_util::builder::embed::{EmbedBuilder, EmbedFooterBuilder, ImageSource};

use crate::{
    db::{Article, Db, Language},
    deepl::DeepL,
    galnet,
};

/// UTC: hourly during the day, every three hours at night
const SCHEDULE: &str = "5 0,3,6,8-18,21 * * *";
const RETRY_DELAY: Duration = Duration::from_mins(5);
/// Older articles we have never seen are not news, e.g. on a fresh database
const MAX_ARTICLE_AGE: TimeDelta = TimeDelta::days(7);

const TITLE_LIMIT: usize = 256;
const DESCRIPTION_LIMIT: usize = 4096;

const UNKNOWN_CHANNEL: u64 = 10003;
const MISSING_ACCESS: u64 = 50001;

pub struct News<'a> {
    pub db: &'a Db,
    pub discord: &'a Client,
    pub http: reqwest::Client,
    pub galnet_url: String,
    /// Without it, Czech subscribers get the English text
    pub deepl: Option<DeepL>,
}

impl News<'_> {
    /// Checks at startup and then on schedule, forever.
    pub async fn run(&self) -> Result<()> {
        let schedule = Cron::from_str(SCHEDULE)?;
        loop {
            if let Err(error) = self.save_new_articles().await {
                error!("Checking for news failed: {error:#}");
            }
            // Deliveries left over from an earlier run must go out even if Galnet is down
            let all_sent = self.deliver().await?;

            let now = Utc::now();
            let next = schedule.find_next_occurrence(&now, false)?;
            let until_next = (next - now).to_std()?;
            tokio::time::sleep(if all_sent {
                until_next
            } else {
                until_next.min(RETRY_DELAY)
            })
            .await;
        }
    }

    async fn save_new_articles(&self) -> Result<()> {
        let oldest_allowed = (Utc::now() - MAX_ARTICLE_AGE).timestamp();
        for article in galnet::fetch_articles(&self.http, &self.galnet_url).await? {
            if article.published_at < oldest_allowed || self.db.has_article(&article.galnet_id)? {
                continue;
            }
            let czech = self.translate(&article).await;
            self.db
                .save_article([(Language::English, &article), (Language::Czech, &czech)])?;
            info!("Saved article {}", article.galnet_id);
        }
        Ok(())
    }

    /// Falls back to the English text, so a `DeepL` outage never holds back the news.
    async fn translate(&self, article: &Article) -> Article {
        let Some(deepl) = &self.deepl else {
            return article.clone();
        };
        deepl
            .to_czech(&self.http, article)
            .await
            .unwrap_or_else(|error| {
                error!("Translation failed, using English text: {error:#}");
                article.clone()
            })
    }

    /// Returns false when some deliveries have to be retried.
    async fn deliver(&self) -> Result<bool> {
        let mut all_sent = true;
        for delivery in self.db.pending_deliveries()? {
            let guild_id = delivery.guild_id;
            let result = self
                .discord
                .create_message(delivery.channel_id)
                .embeds(&[create_embed(&delivery.article)?])
                .await;
            match result {
                Ok(_) => self.db.finish_delivery(&delivery)?,
                Err(error) if is_unreachable(&error) => {
                    info!("Removing server {guild_id}, its channel is unreachable: {error}");
                    self.db.remove_unreachable(guild_id, delivery.channel_id)?;
                }
                Err(error) if is_permanent(&error) => {
                    error!("Giving up on server {guild_id}: {error}");
                    self.db.finish_delivery(&delivery)?;
                }
                Err(error) => {
                    warn!("Delivery to server {guild_id} failed, will retry: {error}");
                    all_sent = false;
                }
            }
        }
        Ok(all_sent)
    }
}

/// The channel is gone or the bot can no longer see it.
fn is_unreachable(error: &Error) -> bool {
    matches!(
        error.kind(),
        ErrorType::Response { error: ApiError::General(error), .. }
            if [UNKNOWN_CHANNEL, MISSING_ACCESS].contains(&error.code)
    )
}

/// Discord will never accept this message. A wrong token (401) is fixable, so it does not count.
fn is_permanent(error: &Error) -> bool {
    match error.kind() {
        ErrorType::Validation => true,
        ErrorType::Response { status, .. } => status.is_client_error() && status.get() != 401,
        _ => false,
    }
}

fn create_embed(article: &Article) -> Result<Embed> {
    let mut embed = EmbedBuilder::new()
        .title(truncate(&article.title, TITLE_LIMIT))
        .description(truncate(&article.content, DESCRIPTION_LIMIT))
        .color(0x00fb_9227)
        .url(format!(
            "https://community.elitedangerous.com/galnet/uid/{}",
            article.galnet_id
        ))
        .timestamp(Timestamp::from_secs(article.published_at)?)
        .footer(EmbedFooterBuilder::new("Galnet").icon_url(ImageSource::url(
            "https://raw.githubusercontent.com/jovanblazek/ED-Reporter/main/assets/reporter-logo.png",
        )?));
    if let Some(name) = &article.image_name {
        embed = embed.image(ImageSource::url(format!(
            "https://hosting.zaonce.net/elite-dangerous/galnet/{name}.png"
        ))?);
    }
    Ok(embed.build())
}

fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_owned();
    }
    text.chars().take(limit - 1).chain(['…']).collect()
}

#[cfg(test)]
mod tests;

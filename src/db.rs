use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Result, Row, params};
use twilight_model::id::{
    Id,
    marker::{ChannelMarker, GuildMarker},
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Language {
    English,
    Czech,
}

impl Language {
    pub const ALL: [Self; 2] = [Self::English, Self::Czech];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::English => "ENGLISH",
            Self::Czech => "CZECH",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Article {
    pub galnet_id: String,
    /// Unix seconds
    pub published_at: i64,
    pub title: String,
    pub content: String,
    pub image_name: Option<String>,
}

pub struct Delivery {
    pub guild_id: Id<GuildMarker>,
    pub channel_id: Id<ChannelMarker>,
    /// In the language of the server
    pub article: Article,
}

pub struct Db(Connection);

impl Db {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.pragma_update(None, "foreign_keys", true)?;
        connection.execute_batch(include_str!("schema.sql"))?;
        Ok(Self(connection))
    }

    pub fn subscribe(
        &self,
        guild_id: Id<GuildMarker>,
        channel_id: Id<ChannelMarker>,
        language: Language,
    ) -> Result<()> {
        self.0.execute(
            "INSERT INTO subscribers (guild_id, channel_id, language) VALUES (?, ?, ?)
             ON CONFLICT (guild_id) DO UPDATE
             SET channel_id = excluded.channel_id, language = excluded.language",
            params![to_sql(guild_id), to_sql(channel_id), language.as_str()],
        )?;
        Ok(())
    }

    /// Returns whether the server was subscribed.
    pub fn unsubscribe(&self, guild_id: Id<GuildMarker>) -> Result<bool> {
        let deleted = self.0.execute(
            "DELETE FROM subscribers WHERE guild_id = ?",
            [to_sql(guild_id)],
        )?;
        Ok(deleted > 0)
    }

    /// Matches the channel too, so a server that has just moved to a new channel is kept.
    pub fn remove_unreachable(
        &self,
        guild_id: Id<GuildMarker>,
        channel_id: Id<ChannelMarker>,
    ) -> Result<()> {
        self.0.execute(
            "DELETE FROM subscribers WHERE guild_id = ? AND channel_id = ?",
            [to_sql(guild_id), to_sql(channel_id)],
        )?;
        Ok(())
    }

    pub fn has_article(&self, galnet_id: &str) -> Result<bool> {
        let found = self
            .0
            .query_row(
                "SELECT 1 FROM articles WHERE galnet_id = ?",
                [galnet_id],
                |_| Ok(()),
            )
            .optional()?;
        Ok(found.is_some())
    }

    /// Saves all language versions of an article and schedules it for every subscriber.
    pub fn save_article(&self, versions: [(Language, &Article); 2]) -> Result<()> {
        let transaction = self.0.unchecked_transaction()?;
        for (language, article) in versions {
            transaction.execute(
                "INSERT INTO articles
                   (galnet_id, language, published_at, title, content, image_name)
                 VALUES (?, ?, ?, ?, ?, ?)",
                params![
                    article.galnet_id,
                    language.as_str(),
                    article.published_at,
                    article.title,
                    article.content,
                    article.image_name
                ],
            )?;
        }
        transaction.execute(
            "INSERT INTO deliveries (guild_id, galnet_id) SELECT guild_id, ? FROM subscribers",
            [&versions[0].1.galnet_id],
        )?;
        transaction.commit()
    }

    /// Oldest articles first.
    pub fn pending_deliveries(&self) -> Result<Vec<Delivery>> {
        self.0
            .prepare(
                "SELECT s.guild_id, s.channel_id,
                        a.galnet_id, a.published_at, a.title, a.content, a.image_name
                 FROM deliveries d
                 JOIN subscribers s ON s.guild_id = d.guild_id
                 JOIN articles a ON a.galnet_id = d.galnet_id AND a.language = s.language
                 ORDER BY a.published_at",
            )?
            .query_map([], |row| {
                Ok(Delivery {
                    guild_id: read_id(row, 0)?,
                    channel_id: read_id(row, 1)?,
                    article: Article {
                        galnet_id: row.get(2)?,
                        published_at: row.get(3)?,
                        title: row.get(4)?,
                        content: row.get(5)?,
                        image_name: row.get(6)?,
                    },
                })
            })?
            .collect()
    }

    pub fn finish_delivery(&self, delivery: &Delivery) -> Result<()> {
        self.0.execute(
            "DELETE FROM deliveries WHERE guild_id = ? AND galnet_id = ?",
            params![to_sql(delivery.guild_id), delivery.article.galnet_id],
        )?;
        Ok(())
    }
}

// SQLite integers are signed. Discord ids stay below 2^63 until the year 2084.
fn to_sql<T>(id: Id<T>) -> i64 {
    id.get().cast_signed()
}

fn read_id<T>(row: &Row, index: usize) -> Result<Id<T>> {
    let id: i64 = row.get(index)?;
    Id::new_checked(id.cast_unsigned()).ok_or(rusqlite::Error::IntegralValueOutOfRange(index, id))
}

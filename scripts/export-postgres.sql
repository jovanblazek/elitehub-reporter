-- Turns the old Postgres data into INSERT statements for SQLite. See "Migrating" in the README.
-- Articles are only needed so that the bot does not send them again.
SELECT format(
  'INSERT OR REPLACE INTO subscribers (guild_id, channel_id, language) VALUES (%s, %s, %L);',
  "guildId", "channelId", "language"
)
FROM "Subscriber";

SELECT format(
  'INSERT OR IGNORE INTO articles (galnet_id, language, published_at, title, content) VALUES (%s, %s, %s, %s, %s);',
  quote_literal("galnetId"), quote_literal("language"),
  extract(epoch FROM "galnetPublishedAt")::bigint, '''''', ''''''
)
FROM "Article"
WHERE "galnetPublishedAt" > now() - interval '30 days';

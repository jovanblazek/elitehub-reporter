-- Turns the old Postgres data into INSERT statements for D1. See "Migrating" in the README.
-- Articles are marked as already queued, so old news is not sent again.
SELECT 'INSERT OR REPLACE INTO subscribers (guild_id, channel_id, language) VALUES ('
  || concat_ws(', ',
    '''' || replace("guildId", '''', '''''') || '''',
    '''' || replace("channelId", '''', '''''') || '''',
    '''' || "language" || '''')
  || ');'
FROM "Subscriber";

SELECT 'INSERT OR IGNORE INTO articles '
  || '(galnet_id, language, published_at, title, content, image_name, queued_at) VALUES ('
  || concat_ws(', ',
    '''' || replace("galnetId", '''', '''''') || '''',
    '''' || "language" || '''',
    '''' || to_char("galnetPublishedAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '''',
    '''' || replace("title", '''', '''''') || '''',
    '''' || replace("content", '''', '''''') || '''',
    '''' || replace("imageName", '''', '''''') || '''',
    '''' || to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '''')
  || ');'
FROM "Article"
WHERE "galnetPublishedAt" > now() - interval '1 year';

CREATE TABLE IF NOT EXISTS subscribers (
  guild_id   INTEGER PRIMARY KEY,
  channel_id INTEGER NOT NULL,
  language   TEXT NOT NULL CHECK (language IN ('ENGLISH', 'CZECH'))
) STRICT;

CREATE TABLE IF NOT EXISTS articles (
  galnet_id    TEXT NOT NULL,
  language     TEXT NOT NULL CHECK (language IN ('ENGLISH', 'CZECH')),
  published_at INTEGER NOT NULL, -- Unix seconds
  title        TEXT NOT NULL,
  content      TEXT NOT NULL,
  image_name   TEXT,
  PRIMARY KEY (galnet_id, language)
) STRICT;

-- Articles still to be sent. A row is deleted once Discord has accepted the message.
CREATE TABLE IF NOT EXISTS deliveries (
  guild_id  INTEGER NOT NULL REFERENCES subscribers ON DELETE CASCADE,
  galnet_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, galnet_id)
) STRICT;

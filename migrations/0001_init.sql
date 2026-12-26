CREATE TABLE subscribers (
  guild_id   TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  language   TEXT NOT NULL CHECK (language IN ('ENGLISH', 'CZECH'))
);

CREATE TABLE articles (
  galnet_id    TEXT NOT NULL,
  language     TEXT NOT NULL CHECK (language IN ('ENGLISH', 'CZECH')),
  published_at TEXT NOT NULL,
  title        TEXT NOT NULL,
  content      TEXT NOT NULL,
  image_name   TEXT,
  -- NULL until deliveries for every subscriber have been accepted by the queue
  queued_at    TEXT,
  PRIMARY KEY (galnet_id, language)
);

CREATE INDEX articles_pending ON articles (published_at) WHERE queued_at IS NULL;

-- Programmes that pass rule 1 (configured channel, start Mon-Fri 16:00-23:59 Europe/Zagreb), all kinds.
-- id = "<channelId>|<start_utc>". All times are UTC ISO strings.
CREATE TABLE programmes (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  start_utc TEXT NOT NULL,
  end_utc TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  genres TEXT NOT NULL, -- JSON array of category names
  duration_min INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('documentary', 'film', 'show')),
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_programmes_start_utc ON programmes (start_utc);

CREATE TABLE starred (
  programme_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  reminded_2h_at TEXT,
  reminded_5m_at TEXT
);

CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

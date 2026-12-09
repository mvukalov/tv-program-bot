-- Phase 3: change notices for starred programmes, queued by /ingest and sent by the every-minute cron.
-- Reminder state stays in starred.reminded_2h_at / reminded_5m_at (0001), so there is no reminders table.
-- sent_at NULL = pending; a notice skipped after 24 h gets sent_at too, without a send.
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('moved', 'vanished')),
  payload TEXT NOT NULL, -- JSON: title, channel, start (epoch ms), newStart for moved
  created_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_notices_pending ON notices (id) WHERE sent_at IS NULL;

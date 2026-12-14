-- Log of the messages in the chat, for the nightly cleanup and for navigation to a schedule already in the chat.
-- No message text. Rows are few (the cleanup empties the table every night), so there is no index beyond UNIQUE.
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  telegram_message_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('heading', 'card', 'other', 'user')),
  for_date TEXT, -- Zagreb date YYYY-MM-DD of a heading or card
  scope TEXT CHECK (scope IN ('day', 'week')), -- 'day': /danas, 'week': digest; NULL: not a navigation target
  keep INTEGER NOT NULL DEFAULT 0 CHECK (keep IN (0, 1)), -- 1: the cleanup leaves it (newest /start reply)
  created_at TEXT NOT NULL,
  UNIQUE (chat_id, telegram_message_id)
);

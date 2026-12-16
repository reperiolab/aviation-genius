-- Tables used by the app itself (the data tables are in pipeline/schema.sql).
CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  referrer TEXT NOT NULL,
  contact INTEGER NOT NULL DEFAULT 0,   -- 1 = agreed to news emails
  contact_at TEXT NOT NULL,             -- when that choice was last made
  policy TEXT,                          -- privacy policy date shown at sign-in
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, type TEXT NOT NULL, key TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, message TEXT NOT NULL, page TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS api_cache (k TEXT PRIMARY KEY, ver TEXT NOT NULL, body TEXT NOT NULL);

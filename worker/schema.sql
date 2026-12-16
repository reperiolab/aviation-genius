-- Tables used by the app itself (the data tables are in pipeline/schema.sql).
CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  referrer TEXT NOT NULL,
  contact INTEGER NOT NULL DEFAULT 0,   -- 1 = agreed to news emails
  contact_at TEXT NOT NULL,             -- when that choice was last made
  policy TEXT,                          -- privacy policy date shown at sign-in
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  code TEXT,                            -- this person's own invite code (5 uses)
  invited_by TEXT                       -- the invite code they entered with
);
CREATE UNIQUE INDEX IF NOT EXISTS users_code ON users (code);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, type TEXT NOT NULL, key TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, message TEXT NOT NULL, page TEXT, created_at TEXT NOT NULL, kind TEXT, voice_id TEXT);
CREATE TABLE IF NOT EXISTS voice (id TEXT PRIMARY KEY, mime TEXT NOT NULL, secs INTEGER, data BLOB NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS api_cache (k TEXT PRIMARY KEY, ver TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices (device TEXT PRIMARY KEY, email TEXT NOT NULL, linked_at TEXT NOT NULL);
-- One line per person: what they did and for how long.
CREATE VIEW IF NOT EXISTS user_stats AS
SELECT u.email, u.referrer, u.contact, u.created_at AS joined, max(e.created_at) AS last_active,
  count(DISTINCT substr(e.created_at, 1, 10)) AS days_active,
  round(sum(CASE WHEN e.type = 'time' THEN CAST(e.key AS REAL) ELSE 0 END) / 60.0, 1) AS minutes,
  sum(e.type = 'profile') AS profiles, sum(e.type = 'ranking') AS rankings, sum(e.type = 'quiz') AS quiz_answers,
  sum(e.type = 'fare') AS fare_checks, sum(e.type = 'buy') AS upgrade_taps
FROM users u LEFT JOIN devices d ON d.email = u.email LEFT JOIN events e ON e.device = d.device
GROUP BY u.email;
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);

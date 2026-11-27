CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, definition TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','paused','finished','deleted')),
  next_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  fingerprint TEXT, last_check INTEGER
);
CREATE INDEX IF NOT EXISTS tasks_due ON tasks(next_at) WHERE status='active';
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), title TEXT NOT NULL,
  definition TEXT NOT NULL, scheduled_at INTEGER NOT NULL, manual INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
  ready_at INTEGER NOT NULL, lease TEXT, started_at INTEGER, finished_at INTEGER, duration_ms INTEGER,
  result TEXT, error TEXT, delivery TEXT NOT NULL DEFAULT 'none', delivery_error TEXT, delivery_started_at INTEGER
);
CREATE INDEX IF NOT EXISTS run_ready ON runs(ready_at) WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS run_task ON runs(task_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS run_history ON runs(scheduled_at DESC);
CREATE INDEX IF NOT EXISTS delivery_pending ON runs(scheduled_at) WHERE delivery IN ('pending','sending');
CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day,kind));
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, time INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memory (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS confirmations (id TEXT PRIMARY KEY, channel TEXT NOT NULL, action TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, time INTEGER NOT NULL, status TEXT NOT NULL);

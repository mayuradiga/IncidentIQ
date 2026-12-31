CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','developer'))
);
CREATE TABLE IF NOT EXISTS monitors (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unknown',
  failures INT NOT NULL DEFAULT 0,
  last_checked TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS incidents (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved')),
  assignee_id INT REFERENCES users(id),
  monitor_id INT REFERENCES monitors(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
-- At most one unresolved incident per monitor, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS one_open_incident_per_monitor
  ON incidents(monitor_id) WHERE status <> 'resolved';
CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  incident_id INT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id),
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS escalation_level INT NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;
-- A small job queue kept in Postgres, so pending escalations survive restarts.
CREATE TABLE IF NOT EXISTS jobs (
  id SERIAL PRIMARY KEY,
  incident_id INT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  run_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  done_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(run_at) WHERE done_at IS NULL;
ALTER TABLE monitors ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS checks (
  id SERIAL PRIMARY KEY,
  monitor_id INT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  up BOOLEAN NOT NULL,
  ms INT NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS checks_recent ON checks(monitor_id, checked_at DESC);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Outbox: an alert is saved in the same transaction as the change that caused it,
-- and a worker delivers it afterwards, with retries.
CREATE TABLE IF NOT EXISTS alerts (
  id SERIAL PRIMARY KEY,
  message TEXT NOT NULL,
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts INT NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ
);
CREATE OR REPLACE FUNCTION queue_alert() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM settings WHERE key = 'webhook') THEN
    INSERT INTO alerts (message) VALUES (
      CASE WHEN TG_OP = 'INSERT' THEN 'New ' ELSE 'Escalated ' END
      || NEW.severity || ' incident #' || NEW.id || ': ' || NEW.title);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS incident_opened ON incidents;
CREATE TRIGGER incident_opened AFTER INSERT ON incidents FOR EACH ROW EXECUTE FUNCTION queue_alert();
DROP TRIGGER IF EXISTS incident_escalated ON incidents;
CREATE TRIGGER incident_escalated AFTER UPDATE OF escalation_level ON incidents FOR EACH ROW EXECUTE FUNCTION queue_alert();

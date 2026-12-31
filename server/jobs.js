import { escalationDelay } from './incidents.js';

const NEXT = { low: 'medium', medium: 'high', high: 'critical', critical: 'critical' };
const MAX_LEVEL = 2;

// One statement: raise the level and severity, record it, and schedule the next step.
// It does nothing unless the incident is still open (not acknowledged).
const ESCALATE = `
  WITH i AS (
    UPDATE incidents SET escalation_level = escalation_level + 1, severity = $2
    WHERE id = $1 AND status = 'open' AND escalation_level < $3
    RETURNING id, escalation_level
  ), e AS (
    INSERT INTO events (incident_id, message)
    SELECT id, 'Escalated to level ' || escalation_level || ': nobody acknowledged it in time' FROM i
  ), j AS (
    INSERT INTO jobs (incident_id, run_at)
    SELECT id, now() + make_interval(secs => $4) FROM i WHERE escalation_level < $3
  )
  SELECT id FROM i`;

export async function runJobs(db, notify) {
  // Claiming pushes run_at forward as a lease: if the server crashes, the job runs again.
  // SKIP LOCKED stops two servers from claiming the same job.
  const jobs = await db.query(
    `UPDATE jobs SET attempts = attempts + 1, run_at = now() + interval '1 minute'
     WHERE id IN (SELECT id FROM jobs WHERE done_at IS NULL AND run_at <= now() AND attempts < 5
                  ORDER BY run_at LIMIT 10 FOR UPDATE SKIP LOCKED)
     RETURNING id, incident_id`);
  for (const job of jobs) {
    try {
      const [incident] = await db.query('SELECT severity FROM incidents WHERE id = $1', [job.incident_id]);
      if (incident) {
        const severity = NEXT[incident.severity];
        const escalated = await db.query(ESCALATE, [job.incident_id, severity, MAX_LEVEL, escalationDelay(severity)]);
        if (escalated.length) notify();
      }
      await db.query('UPDATE jobs SET done_at = now() WHERE id = $1', [job.id]);
    } catch (e) {
      console.error(`Job ${job.id} failed and will be retried:`, e);
    }
  }
}

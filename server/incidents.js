// Minutes an incident may stay unacknowledged before it is escalated.
const MINUTES = { critical: 5, high: 15, medium: 60, low: 240 };
export const escalationDelay = (severity) => Number(process.env.ESCALATE_SECONDS) || MINUTES[severity] * 60;

// The incident and its escalation job are written in one statement, so there is
// never an incident without a job. Returns nothing if this monitor already has one open.
export async function openIncident(db, { title, severity, monitorId = null }) {
  const [incident] = await db.query(
    `WITH incident AS (
       INSERT INTO incidents (title, severity, monitor_id) VALUES ($1, $2, $3)
       ON CONFLICT (monitor_id) WHERE status <> 'resolved' DO NOTHING RETURNING *
     ), job AS (
       INSERT INTO jobs (incident_id, run_at) SELECT id, now() + make_interval(secs => $4) FROM incident
     )
     SELECT * FROM incident`,
    [title, severity, monitorId, escalationDelay(severity)]);
  return incident;
}

// Gives the incident to the developer with the fewest unresolved incidents.
export async function autoAssign(db, incidentId) {
  const [dev] = await db.query(
    `SELECT u.id, u.name FROM users u
     LEFT JOIN incidents i ON i.assignee_id = u.id AND i.status <> 'resolved'
     WHERE u.role = 'developer' GROUP BY u.id ORDER BY count(i.id), u.id LIMIT 1`);
  if (!dev) return;
  await db.query('UPDATE incidents SET assignee_id = $1 WHERE id = $2', [dev.id, incidentId]);
  await db.query('INSERT INTO events (incident_id, message) VALUES ($1, $2)', [incidentId, `Automatically assigned to ${dev.name}`]);
}

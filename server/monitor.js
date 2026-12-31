import { autoAssign, openIncident } from './incidents.js';

// Checks every monitor. Two failures in a row open one incident.
export async function runChecks(db, check, notify) {
  const monitors = await db.query('SELECT * FROM monitors ORDER BY id');
  await Promise.all(monitors.map(async (m) => {
    const started = Date.now();
    const up = await check(m.url);
    const ms = Date.now() - started;
    const [row] = await db.query(
      `UPDATE monitors SET status = $1, last_checked = now(),
       failures = CASE WHEN $1 = 'up' THEN 0 ELSE failures + 1 END
       WHERE id = $2 RETURNING failures`,
      [up ? 'up' : 'down', m.id]);
    if (!row) return; // deleted while we were checking
    await db.query('INSERT INTO checks (monitor_id, up, ms) VALUES ($1, $2, $3)', [m.id, up, ms]);
    if (!up && row.failures >= 2) {
      const incident = await openIncident(db, { title: `${m.name} is down`, severity: 'high', monitorId: m.id });
      if (incident) {
        await db.query('INSERT INTO events (incident_id, message) VALUES ($1, $2)',
          [incident.id, `Opened automatically after ${row.failures} failed checks of ${m.url}`]);
        await autoAssign(db, incident.id);
      }
    } else if (up && m.status === 'down') {
      await db.query(
        `INSERT INTO events (incident_id, message)
         SELECT id, 'Monitor is responding again' FROM incidents WHERE monitor_id = $1 AND status <> 'resolved'`,
        [m.id]);
    }
  }));
  await db.query(`DELETE FROM checks WHERE checked_at < now() - interval '24 hours'`);
  if (monitors.length) notify();
}

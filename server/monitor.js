// Checks every monitor. Two failures in a row open one incident.
export async function runChecks(db, check, notify) {
  const monitors = await db.query('SELECT * FROM monitors ORDER BY id');
  await Promise.all(monitors.map(async (m) => {
    const up = await check(m.url);
    const [row] = await db.query(
      `UPDATE monitors SET status = $1, last_checked = now(),
       failures = CASE WHEN $1 = 'up' THEN 0 ELSE failures + 1 END
       WHERE id = $2 RETURNING failures`,
      [up ? 'up' : 'down', m.id]);
    if (!row) return; // deleted while we were checking
    if (!up && row.failures >= 2) {
      const [incident] = await db.query(
        `INSERT INTO incidents (title, severity, monitor_id) VALUES ($1, 'high', $2)
         ON CONFLICT (monitor_id) WHERE status <> 'resolved' DO NOTHING RETURNING id`,
        [`${m.name} is down`, m.id]);
      if (incident) {
        await db.query('INSERT INTO events (incident_id, message) VALUES ($1, $2)',
          [incident.id, `Opened automatically after ${row.failures} failed checks of ${m.url}`]);
      }
    } else if (up && m.status === 'down') {
      await db.query(
        `INSERT INTO events (incident_id, message)
         SELECT id, 'Monitor is responding again' FROM incidents WHERE monitor_id = $1 AND status <> 'resolved'`,
        [m.id]);
    }
  }));
  if (monitors.length) notify();
}

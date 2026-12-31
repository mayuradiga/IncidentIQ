// Only Slack and Discord webhook addresses are accepted, so this cannot be used
// to make the server call arbitrary hosts.
export function parseWebhook(raw) {
  const url = new URL(raw);
  const ok = url.protocol === 'https:' && !url.port &&
    ((url.hostname === 'hooks.slack.com' && url.pathname.startsWith('/services/')) ||
     (url.hostname === 'discord.com' && url.pathname.startsWith('/api/webhooks/')));
  if (!ok) throw new Error('Enter a Slack or Discord webhook URL');
  return url;
}

export async function postWebhook(webhook, message) {
  const url = parseWebhook(webhook);
  const body = url.hostname === 'discord.com'
    ? { content: message, allowed_mentions: { parse: [] } } // a title must not ping everyone
    : { text: message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') };
  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Webhook answered ${res.status}`);
}

export async function sendAlerts(db, post = postWebhook) {
  const [setting] = await db.query(`SELECT value FROM settings WHERE key = 'webhook'`);
  if (!setting) return;
  // Claiming sets the next retry time: 1, 2, 4, 8 and 16 minutes (exponential backoff).
  const alerts = await db.query(
    `UPDATE alerts SET attempts = attempts + 1, run_at = now() + make_interval(mins => (2 ^ attempts)::int)
     WHERE id IN (SELECT id FROM alerts WHERE sent_at IS NULL AND run_at <= now() AND attempts < 5
                  ORDER BY id LIMIT 5 FOR UPDATE SKIP LOCKED)
     RETURNING id, message`);
  let delivered = 0;
  for (const alert of alerts) {
    try {
      await post(setting.value, alert.message);
      await db.query('UPDATE alerts SET sent_at = now() WHERE id = $1', [alert.id]);
      delivered++;
    } catch (e) {
      console.error(`Alert ${alert.id} not delivered: ${e.message}`);
    }
  }
  return delivered;
}

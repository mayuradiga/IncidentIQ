import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { runChecks } from '../server/monitor.js';
import { runJobs } from '../server/jobs.js';
import { sendAlerts } from '../server/alerts.js';
import { DEMO, promoteAdmin, setupDemo } from '../server/demo.js';
import { isPublicIp, parseUrl } from '../server/safeUrl.js';

test('private addresses are rejected (SSRF protection)', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  assert.equal(isPublicIp('8.8.8.8'), true);
  for (const url of ['http://localhost', 'http://127.1', 'http://[::1]/', 'file:///etc/passwd']) {
    assert.throws(() => parseUrl(url), url);
  }
});

test('roles, incidents and automatic monitoring', async (t) => {
  const db = await createDb();
  const server = createApp({ db, secret: 'test-secret' }).listen(0);
  t.after(async () => { server.close(); await db.close(); }); // also runs when an assertion fails
  const call = async (path, method, body, token) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const register = async (name) =>
    (await call('/register', 'POST', { name, email: `${name}@example.com`, password: 'password123' })).body;

  const admin = await register('admin');
  const dev = await register('dev');
  assert.equal(admin.user.role, 'admin');
  assert.equal(dev.user.role, 'developer');
  assert.equal((await call('/incidents', 'GET', undefined, 'bad')).status, 401);
  assert.equal((await call('/monitors', 'POST', { name: 'x', url: 'https://example.com' }, dev.token)).status, 403);

  const { body: incident } = await call('/incidents', 'POST', { title: 'API slow', severity: 'low' }, dev.token);
  const path = `/incidents/${incident.id}`;
  assert.equal((await call(path, 'PATCH', { status: 'resolved' }, dev.token)).status, 403);
  await call(path, 'PATCH', { assigneeId: dev.user.id }, admin.token);
  assert.equal((await call(path, 'PATCH', { status: 'resolved' }, dev.token)).status, 200);

  await call('/monitors', 'POST', { name: 'Shop', url: 'https://example.com' }, admin.token);
  const down = async () => false;
  const count = async () => (await call('/incidents', 'GET', undefined, admin.token)).body.length;
  await runChecks(db, down, () => {});
  assert.equal(await count(), 1, 'one failure is not enough');
  await runChecks(db, down, () => {});
  await runChecks(db, down, () => {});
  assert.equal(await count(), 2, 'exactly one incident for the outage');
  const [{ last_value: used }] = await db.query('SELECT last_value::int FROM incidents_id_seq');
  assert.equal(used, 2, 'repeated failed checks do not use up incident numbers');

  // The monitor incident goes to the only developer.
  const list = async () => (await call('/incidents', 'GET', undefined, admin.token)).body;
  const auto = (await list())[0];
  assert.equal(auto.assignee, 'dev');

  // Make every job due: the open incident escalates, the resolved one does not.
  const due = async () => {
    await db.query('UPDATE jobs SET run_at = now() WHERE done_at IS NULL');
    await runJobs(db, () => {});
  };
  await due();
  assert.equal((await list())[0].severity, 'critical');
  assert.equal((await list())[1].escalation_level, 0);
  await due();
  await due();
  assert.equal((await list())[0].escalation_level, 2, 'stops at level 2');

  const { body: stats } = await call('/analytics', 'GET', undefined, admin.token);
  assert.equal(stats.total, 2);
  assert.equal(stats.unresolved, 1);
  assert.equal(stats.escalated, 1);
  assert.ok(stats.minutes_to_resolve >= 0);

  // Status only moves forwards, and a rejected request changes nothing.
  const open = `/incidents/${auto.id}`;
  assert.equal((await call(open, 'PATCH', { status: 'open' }, admin.token)).status, 400);
  assert.equal((await call(open, 'PATCH', { assigneeId: admin.user.id, status: 'nonsense' }, admin.token)).status, 400);
  assert.equal((await list())[0].assignee, 'dev');
  assert.equal((await call(open, 'PATCH', { status: 'acknowledged' }, admin.token)).status, 200);
  assert.equal((await call(open, 'PATCH', { status: 'acknowledged' }, admin.token)).status, 409);

  // Successful logins are never rate limited; repeated wrong passwords are.
  const login = async (password) => (await call('/login', 'POST', { email: 'dev@example.com', password })).status;
  for (let i = 0; i < 25; i++) assert.equal(await login('password123'), 200);
  for (let i = 0; i < 20; i++) assert.equal(await login('wrong'), 401);
  assert.equal(await login('wrong'), 429);

  // Alerts: only Slack and Discord addresses, retried until delivered.
  assert.equal((await call('/settings/alerts', 'PUT', { webhook: 'https://evil.example/x' }, admin.token)).status, 400);
  assert.equal((await call('/settings/alerts', 'PUT', { webhook: 'https://discord.com/api/webhooks/1/x' }, admin.token)).status, 200);
  await call('/incidents', 'POST', { title: 'Cache down', severity: 'high' }, admin.token);
  const sent = [];
  await sendAlerts(db, async () => { throw new Error('offline'); });
  await db.query('UPDATE alerts SET run_at = now()');
  await sendAlerts(db, async (url, message) => sent.push(message));
  assert.equal(sent.length, 2);
  assert.match(sent[1], /New high incident #\d+: Cache down/);

  // The demo account never takes the admin seat and cannot be promoted.
  const fresh = await createDb();
  await setupDemo(fresh, true);
  const other = createApp({ db: fresh, secret: 's', demo: true }).listen(0);
  t.after(async () => { other.close(); await fresh.close(); });
  const post = async (path, body) => (await fetch(`http://127.0.0.1:${other.address().port}/api${path}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  assert.equal((await post('/register', { name: 'Owner', email: 'o@example.com', password: 'password123' })).user.role, 'admin');
  const visitor = await post('/login', DEMO);
  assert.equal(visitor.user.role, 'developer');

  await post('/register', { name: 'New', email: 'new@example.com', password: 'password123' });
  await promoteAdmin(fresh, ' New@Example.com ');
  await promoteAdmin(fresh, DEMO.email);
  const roles = await fresh.query('SELECT email, role FROM users');
  assert.equal(roles.find((u) => u.email === 'new@example.com').role, 'admin');
  assert.equal(roles.find((u) => u.email === DEMO.email).role, 'developer');

  // The status page needs no login, shows only public monitors and hides URLs.
  assert.deepEqual((await call('/public/status', 'GET')).body, []);
  await call('/monitors/1', 'PATCH', { isPublic: true }, admin.token);
  const [shown] = (await call('/public/status', 'GET')).body;
  assert.equal(shown.name, 'Shop');
  assert.equal(shown.uptime, 0);
  assert.equal(shown.history.length, 3);
  assert.equal(shown.url, undefined);

});

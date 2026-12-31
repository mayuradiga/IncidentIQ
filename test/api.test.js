import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { runChecks } from '../server/monitor.js';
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

test('roles, incidents and automatic monitoring', async () => {
  const db = await createDb();
  const server = createApp({ db, secret: 'test-secret' }).listen(0);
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

  server.close();
  await db.close();
});

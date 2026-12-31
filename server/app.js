import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { parseUrl } from './safeUrl.js';

const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const STATUSES = ['open', 'acknowledged', 'resolved'];

export function createApp({ db, secret, notify = () => {} }) {
  const app = express();
  app.use(express.json());

  const fail = (res, code, error) => res.status(code).json({ error });
  const text = (v, max = 200) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
  const toId = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) < 2147483647 ? Number(v) : null);
  const log = (incidentId, userId, message) =>
    db.query('INSERT INTO events (incident_id, user_id, message) VALUES ($1, $2, $3)', [incidentId, userId, message]);
  const session = (u) => ({
    token: jwt.sign({ id: u.id }, secret, { expiresIn: '8h' }),
    user: { id: u.id, name: u.name, role: u.role },
  });

  app.post('/api/register', async (req, res) => {
    const name = text(req.body?.name, 80);
    const email = text(req.body?.email)?.toLowerCase();
    const password = req.body?.password;
    if (!name || !email || typeof password !== 'string' || password.length < 8) {
      return fail(res, 400, 'Name, email and a password of at least 8 characters are required');
    }
    // The first account becomes admin. Everyone after that starts as developer.
    const [user] = await db.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'developer' ELSE 'admin' END)
       ON CONFLICT (email) DO NOTHING RETURNING *`,
      [name, email, await bcrypt.hash(password, 10)]);
    if (!user) return fail(res, 409, 'That email is already registered');
    res.status(201).json(session(user));
  });

  app.post('/api/login', async (req, res) => {
    const email = text(req.body?.email)?.toLowerCase();
    const [user] = await db.query('SELECT * FROM users WHERE email = $1', [email ?? '']);
    if (!user || !(await bcrypt.compare(String(req.body?.password ?? ''), user.password_hash))) {
      return fail(res, 401, 'Wrong email or password');
    }
    res.json(session(user));
  });

  // Everything below needs a valid token. The role is read from the database each
  // time, so a role change takes effect immediately.
  app.use('/api', async (req, res, next) => {
    try {
      const { id } = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), secret);
      [req.user] = await db.query('SELECT id, name, role FROM users WHERE id = $1', [id]);
      if (!req.user) throw new Error('no user');
      next();
    } catch {
      fail(res, 401, 'Please log in');
    }
  });
  const allow = (...roles) => (req, res, next) =>
    roles.includes(req.user.role) ? next() : fail(res, 403, 'Your role does not allow this');

  app.get('/api/users', async (req, res) => res.json(await db.query('SELECT id, name, role FROM users ORDER BY id')));

  app.patch('/api/users/:id', allow('admin'), async (req, res) => {
    const id = toId(req.params.id);
    const role = req.body?.role;
    if (!id || !['manager', 'developer'].includes(role)) return fail(res, 400, 'Role must be manager or developer');
    const [user] = await db.query(`UPDATE users SET role = $1 WHERE id = $2 AND role <> 'admin' RETURNING id, name, role`, [role, id]);
    if (!user) return fail(res, 404, 'User not found');
    notify();
    res.json(user);
  });

  app.get('/api/incidents', async (req, res) => res.json(await db.query(
    `SELECT i.*, u.name AS assignee FROM incidents i LEFT JOIN users u ON u.id = i.assignee_id ORDER BY i.id DESC`)));

  app.post('/api/incidents', async (req, res) => {
    const title = text(req.body?.title);
    const severity = req.body?.severity;
    if (!title || !SEVERITIES.includes(severity)) return fail(res, 400, 'Title and a valid severity are required');
    const [incident] = await db.query('INSERT INTO incidents (title, severity) VALUES ($1, $2) RETURNING *', [title, severity]);
    await log(incident.id, req.user.id, 'Created the incident');
    notify();
    res.status(201).json(incident);
  });

  app.patch('/api/incidents/:id', async (req, res) => {
    const id = toId(req.params.id);
    const [incident] = await db.query('SELECT * FROM incidents WHERE id = $1', [id]);
    if (!incident) return fail(res, 404, 'Incident not found');
    const { status, assigneeId } = req.body ?? {};
    const lead = req.user.role !== 'developer';
    if (assigneeId !== undefined) {
      if (!lead) return fail(res, 403, 'Only admins and managers can assign');
      const [who] = await db.query('SELECT id, name FROM users WHERE id = $1', [toId(assigneeId)]);
      if (!who) return fail(res, 400, 'Unknown user');
      await db.query('UPDATE incidents SET assignee_id = $1 WHERE id = $2', [who.id, id]);
      await log(id, req.user.id, `Assigned to ${who.name}`);
    }
    if (status !== undefined) {
      if (!STATUSES.includes(status)) return fail(res, 400, 'Invalid status');
      if (!lead && incident.assignee_id !== req.user.id) return fail(res, 403, 'Only the assignee can change status');
      if (incident.status === 'resolved') return fail(res, 409, 'This incident is already resolved');
      await db.query(
        `UPDATE incidents SET status = $1, resolved_at = CASE WHEN $1 = 'resolved' THEN now() END WHERE id = $2`,
        [status, id]);
      await log(id, req.user.id, `Changed status to ${status}`);
    }
    notify();
    res.json({ ok: true });
  });

  app.get('/api/incidents/:id/events', async (req, res) => res.json(await db.query(
    `SELECT e.*, u.name AS author FROM events e LEFT JOIN users u ON u.id = e.user_id
     WHERE incident_id = $1 ORDER BY e.id`, [toId(req.params.id)])));

  app.post('/api/incidents/:id/comments', async (req, res) => {
    const [incident] = await db.query('SELECT id FROM incidents WHERE id = $1', [toId(req.params.id)]);
    const message = text(req.body?.message, 1000);
    if (!incident || !message) return fail(res, 400, 'A comment on an existing incident is required');
    await log(incident.id, req.user.id, message);
    notify();
    res.status(201).json({ ok: true });
  });

  app.get('/api/monitors', async (req, res) => res.json(await db.query('SELECT * FROM monitors ORDER BY id')));

  app.post('/api/monitors', allow('admin', 'manager'), async (req, res) => {
    const name = text(req.body?.name, 80);
    if (!name) return fail(res, 400, 'Name is required');
    let url;
    try {
      url = parseUrl(req.body?.url).href;
    } catch (e) {
      return fail(res, 400, e.message);
    }
    const [monitor] = await db.query('INSERT INTO monitors (name, url) VALUES ($1, $2) RETURNING *', [name, url]);
    notify();
    res.status(201).json(monitor);
  });

  app.delete('/api/monitors/:id', allow('admin', 'manager'), async (req, res) => {
    await db.query('DELETE FROM monitors WHERE id = $1', [toId(req.params.id)]);
    notify();
    res.json({ ok: true });
  });

  return app;
}

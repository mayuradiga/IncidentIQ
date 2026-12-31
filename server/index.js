import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { createApp } from './app.js';
import { createDb } from './db.js';
import { promoteAdmin, setupDemo } from './demo.js';
import { checkUrl } from './safeUrl.js';
import { runChecks } from './monitor.js';
import { runJobs } from './jobs.js';
import { sendAlerts } from './alerts.js';

const root = fileURLToPath(new URL('..', import.meta.url));
// The login secret comes from the environment, or is generated once and kept out of Git.
const secretFile = `${root}.secret`;
if (!process.env.JWT_SECRET && !existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'));
const secret = process.env.JWT_SECRET || readFileSync(secretFile, 'utf8');

const db = await createDb(`${root}data`);
const demo = process.env.DEMO_LOGIN === 'true';
await setupDemo(db, demo);
await promoteAdmin(db, process.env.ADMIN_EMAIL);
let io;
const notify = () => io.emit('changed');
const app = createApp({ db, secret, notify, demo });
app.set('trust proxy', 1); // hosting puts a proxy in front; needed for the real client address
app.use(express.static(`${root}dist`));
const server = http.createServer(app);
io = new Server(server);
io.use((socket, next) => {
  try {
    jwt.verify(socket.handshake.auth.token, secret);
    next();
  } catch {
    next(new Error('unauthorized'));
  }
});

let working = false;
setInterval(async () => {
  if (working) return;
  working = true;
  try {
    await runJobs(db, notify);
    if (await sendAlerts(db)) notify();
  } catch (e) {
    console.error('Job worker failed:', e);
  } finally {
    working = false;
  }
}, 5_000);

let checking = false;
setInterval(async () => {
  if (checking) return;
  checking = true;
  try {
    await runChecks(db, checkUrl, notify);
  } catch (e) {
    console.error('Monitor check failed:', e);
  } finally {
    checking = false;
  }
}, 30_000);

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`IncidentIQ is running at http://localhost:${port}`));

# IncidentIQ

Incident management with uptime monitoring. Built with AI coding tools.

## Features
- Registration and login (JWT, bcrypt), with admin, manager and developer roles
- Incidents with severity, assignment, status, comments and a timeline
- Uptime monitors checked every 30 seconds; two failures in a row open one incident
- Live updates with Socket.IO
- SSRF protection on monitored URLs

## Run it
Needs Node.js 20 or newer.

    npm install
    npm run build
    npm start

Open http://localhost:3000. The first account created is the admin.
Run the tests with `npm test`.

## How it fits together
React (client) → Express REST API → PostgreSQL. Locally the database is PGlite
(Postgres that runs inside Node); set `DATABASE_URL` to use a hosted Postgres.
The server runs the monitor loop and tells browsers over Socket.IO to reload.

## Not done yet
Escalation, job queue, analytics dashboard, pagination, rate limiting.

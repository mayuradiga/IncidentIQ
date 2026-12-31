# IncidentIQ

Incident management with uptime monitoring. Built with AI coding tools.

## Features
- Registration and login (JWT, bcrypt), with admin, manager and developer roles
- Incidents with severity, assignment, status, comments and a timeline
- Uptime monitors checked every 30 seconds; two failures in a row open one incident
- Live updates with Socket.IO
- Automatic escalation through a job queue kept in Postgres (leases, retries, SKIP LOCKED)
- Monitor incidents are assigned to the least busy developer
- Analytics: time to acknowledge, time to resolve, counts by severity
- Rate limiting on login and registration
- Response-time graphs and 24-hour uptime per monitor
- Slack and Discord alerts through an outbox table, with exponential backoff
- Public status page at `/#/status`
- Dashboard with charts and light and dark themes
- SSRF protection on monitored URLs

## Architecture

```mermaid
flowchart LR
  B[React dashboard] -- REST + JWT --> A[Express API]
  A -- Socket.IO: something changed --> B
  A --> D[(PostgreSQL)]
  M[Monitor loop] -- checks --> S[Your websites]
  M --> D
  W[Job worker] <--> D
  W -- alerts --> H[Slack / Discord]
```

## Demo login
With `DEMO_LOGIN=true`, visitors can use `demo@example.com` / `demo-visitor`. It is a limited developer account.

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

## Put it online
1. Create a free Postgres database at neon.tech and copy its connection string.
2. On render.com choose New > Blueprint, pick this repository and paste the string as DATABASE_URL.
3. Open the site and register first, so that you are the admin.

## Limits
No email or SMS alerts, no pagination. Monitoring pauses while a free host is asleep.

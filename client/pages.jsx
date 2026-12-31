import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Bars, ResponseChart, UptimeStrip } from './charts.jsx';

const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const time = (m) => (m == null ? '–' : m < 60 ? `${m.toFixed(1)} min` : `${(m / 60).toFixed(1)} h`);
const percent = (v) => (v == null ? '–' : `${v.toFixed(1)}%`);

// Reads a form, sends it, and clears it.
const submit = (run, path, token, method = 'POST') => (e) => {
  e.preventDefault();
  const form = e.target;
  run(async () => { await api(path, token, method, Object.fromEntries(new FormData(form))); form.reset(); });
};

export function Overview({ data }) {
  const { stats, monitors, incidents } = data;
  if (!stats) return <p className="muted">Loading…</p>;
  const down = monitors.filter((m) => m.status === 'down').length;
  const up = monitors.filter((m) => m.status === 'up').length;
  const banner = down ? `${down} service(s) down` : !up ? 'No services checked yet' : up < monitors.length ? 'Some services are waiting for their first check' : 'All monitored services are operational';
  const tiles = [['Unresolved incidents', stats.unresolved], ['Monitors down', down], ['Escalated', stats.escalated],
    ['Time to acknowledge', time(stats.minutes_to_acknowledge)], ['Time to resolve', time(stats.minutes_to_resolve)]];
  return (
    <>
      <div className={`banner ${down ? 'down' : up ? 'up' : 'card'}`}>{banner}</div>
      <div className="row">
        <a className="action" href="#/incidents">+ Report incident</a>
        <a className="action" href="#/monitors">View monitors</a>
        <a className="action" href="#/status">Public status page</a>
      </div>
      <div className="grid tiles">
        {tiles.map(([label, value]) => <div className="card" key={label}><span className="muted">{label}</span><b className="big">{value}</b></div>)}
      </div>
      <div className="grid">
        <div className="card"><h3>Incidents, last 7 days</h3><Bars items={stats.byDay.map((d) => ({ label: d.day, count: d.count }))} /></div>
        <div className="card"><h3>By severity</h3><Bars items={SEVERITIES.map((s) => ({ label: s, count: stats.bySeverity.find((x) => x.severity === s)?.count || 0 }))} /></div>
      </div>
      <div className="card">
        <h3>Latest incidents</h3>
        {incidents.slice(0, 5).map((i) => (
          <div className="row" key={i.id}><span className={`tag ${i.severity}`}>{i.severity}</span><span className="grow">#{i.id} {i.title}</span><span className="muted">{i.status}</span></div>
        ))}
        {!incidents.length && <p className="muted">No incidents yet.</p>}
      </div>
    </>
  );
}

function Incident({ incident, users, me, token, version, run }) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState([]);
  const lead = me.role !== 'developer';
  const canMove = incident.status !== 'resolved' && (lead || incident.assignee_id === me.id);
  useEffect(() => { if (open) run(async () => setEvents(await api(`/incidents/${incident.id}/events`, token))); }, [open, version]);
  const patch = (body) => run(() => api(`/incidents/${incident.id}`, token, 'PATCH', body));
  return (
    <li className={`card incident ${incident.severity}`}>
      <div className="row">
        <span className={`tag ${incident.severity}`}>{incident.severity}</span>
        <button className="link grow" onClick={() => setOpen(!open)}>#{incident.id} {incident.title}</button>
        {incident.escalation_level > 0 && <span className="tag high">escalated L{incident.escalation_level}</span>}
        <span className="muted">{incident.status} · {incident.assignee || 'unassigned'}</span>
      </div>
      {open && (
        <>
          <div className="row">
            {lead && (
              <select value={incident.assignee_id || ''} onChange={(e) => patch({ assigneeId: Number(e.target.value) })}>
                <option value="" disabled>Assign to…</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role})</option>)}
              </select>
            )}
            {canMove && incident.status === 'open' && <button onClick={() => patch({ status: 'acknowledged' })}>Acknowledge</button>}
            {canMove && <button onClick={() => patch({ status: 'resolved' })}>Resolve</button>}
          </div>
          <ul className="timeline">
            {events.map((ev) => (
              <li key={ev.id}><b>{ev.author || 'System'}</b> {ev.message}<br /><span className="muted">{new Date(ev.created_at).toLocaleString()}</span></li>
            ))}
          </ul>
          <form className="row" onSubmit={submit(run, `/incidents/${incident.id}/comments`, token)}>
            <input className="grow" name="message" placeholder="Add a comment" required />
            <button>Comment</button>
          </form>
        </>
      )}
    </li>
  );
}

export function Incidents(props) {
  const { data, token, run } = props;
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const shown = data.incidents.filter((i) => (filter === 'all' || i.status === filter) && i.title.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <form className="row card" onSubmit={submit(run, '/incidents', token)}>
        <input className="grow" name="title" placeholder="What is broken?" required />
        <select name="severity" defaultValue="medium">{SEVERITIES.map((s) => <option key={s}>{s}</option>)}</select>
        <button>Report incident</button>
      </form>
      <div className="row">
        {['all', 'open', 'acknowledged', 'resolved'].map((s) => <button key={s} className={filter === s ? '' : 'ghost'} onClick={() => setFilter(s)}>{s}</button>)}
        <input className="grow" placeholder="Search incidents" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ul>{shown.map((i) => <Incident key={i.id} incident={i} users={data.users} {...props} />)}</ul>
      {!shown.length && <p className="muted">No incidents match.</p>}
    </>
  );
}

export function Monitors({ data, me, token, run }) {
  const lead = me.role !== 'developer';
  return (
    <>
      {lead && (
        <form className="row card" onSubmit={submit(run, '/monitors', token)}>
          <input name="name" placeholder="Name" required />
          <input className="grow" name="url" type="url" placeholder="https://example.com" required />
          <button>Add monitor</button>
        </form>
      )}
      {data.monitors.map((m) => (
        <div className="card" key={m.id}>
          <div className="row">
            <span className={`tag ${m.status}`}>{m.status}</span>
            <b>{m.name}</b>
            <span className="muted grow">{m.url}</span>
            <span>{percent(m.uptime)} uptime</span>
          </div>
          <UptimeStrip history={m.history} />
          <ResponseChart history={m.history} />
          {lead && (
            <div className="row">
              <label className="grow"><input type="checkbox" checked={m.is_public} onChange={(e) => run(() => api(`/monitors/${m.id}`, token, 'PATCH', { isPublic: e.target.checked }))} /> Show on public status page</label>
              <button className="ghost" onClick={() => run(() => api(`/monitors/${m.id}`, token, 'DELETE'))}>Remove</button>
            </div>
          )}
        </div>
      ))}
      {!data.monitors.length && <p className="muted">No monitors yet.</p>}
    </>
  );
}

export function Team({ data, me, token, run }) {
  return (
    <ul>
      {data.users.map((u) => (
        <li className="card row" key={u.id}>
          <span className="avatar">{u.name[0].toUpperCase()}</span>
          <b className="grow">{u.name}</b>
          {me.role !== 'admin' || u.role === 'admin' ? <span className="muted">{u.role}</span> : (
            <select value={u.role} onChange={(e) => run(() => api(`/users/${u.id}`, token, 'PATCH', { role: e.target.value }))}>
              <option>developer</option>
              <option>manager</option>
            </select>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Settings({ token, run, version }) {
  const [alerts, setAlerts] = useState(null);
  useEffect(() => { run(async () => setAlerts(await api('/settings/alerts', token))); }, [version]);
  return (
    <div className="card">
      <h3>Slack or Discord alerts</h3>
      <p className="muted">{alerts?.configured ? `Connected · ${alerts.sent} sent, ${alerts.pending} waiting` : 'Not connected'}</p>
      <form className="row" onSubmit={submit(run, '/settings/alerts', token, 'PUT')}>
        <input className="grow" name="webhook" type="password" placeholder="Paste a webhook URL" required />
        <button>Save</button>
        {alerts?.configured && <button type="button" className="ghost" onClick={() => run(() => api('/settings/alerts', token, 'PUT', {}))}>Disconnect</button>}
      </form>
    </div>
  );
}

export function StatusPage() {
  const [monitors, setMonitors] = useState(null);
  useEffect(() => {
    const load = () => api('/public/status', '').then(setMonitors).catch(() => {});
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, []);
  if (!monitors) return <main className="status"><p>Loading…</p></main>;
  const down = monitors.some((m) => m.status === 'down');
  return (
    <main className="status">
      <p><a href="#/">← Back to IncidentIQ</a></p>
      <h1>Service status</h1>
      <div className={`banner ${down ? 'down' : 'up'}`}>{!monitors.length ? 'No public services yet' : down ? 'Some services are down' : 'All systems operational'}</div>
      {monitors.map((m) => (
        <div className="card" key={m.id}>
          <div className="row"><b className="grow">{m.name}</b><span>{percent(m.uptime)} uptime</span><span className={`tag ${m.status}`}>{m.status}</span></div>
          <UptimeStrip history={m.history} />
        </div>
      ))}
    </main>
  );
}

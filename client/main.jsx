import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import './style.css';

async function api(path, token, method = 'GET', body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
  return data;
}

function Login({ onLogin }) {
  const [isNew, setNew] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    try {
      onLogin(await api(isNew ? '/register' : '/login', '', 'POST', Object.fromEntries(new FormData(e.target))));
    } catch (err) { setError(err.message); }
  }
  return (
    <form className="card login" onSubmit={submit}>
      <h1>IncidentIQ</h1>
      {isNew && <input name="name" placeholder="Name" required />}
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password (8+ characters)" minLength="8" required />
      <button>{isNew ? 'Create account' : 'Log in'}</button>
      <button type="button" className="link" onClick={() => { setNew(!isNew); setError(''); }}>
        {isNew ? 'I already have an account' : 'Create a new account'}
      </button>
      {error && <p className="error">{error}</p>}
    </form>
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
    <li className="card">
      <div className="row">
        <span className={`tag ${incident.severity}`}>{incident.severity}</span>
        <button className="link title" onClick={() => setOpen(!open)}>#{incident.id} {incident.title}</button>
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
              <li key={ev.id}><b>{ev.author || 'System'}</b> {ev.message} <span className="muted">{new Date(ev.created_at).toLocaleString()}</span></li>
            ))}
          </ul>
          <form className="row" onSubmit={(e) => {
            e.preventDefault();
            const form = e.target;
            run(async () => { await api(`/incidents/${incident.id}/comments`, token, 'POST', { message: form.message.value }); form.reset(); });
          }}>
            <input name="message" placeholder="Add a comment" required />
            <button>Comment</button>
          </form>
        </>
      )}
    </li>
  );
}

function Dashboard({ session, logout }) {
  const { token } = session;
  const [data, setData] = useState({ incidents: [], monitors: [], users: [] });
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  const me = data.users.find((u) => u.id === session.user.id) || session.user;
  const lead = me.role !== 'developer';

  const run = useCallback(async (action) => {
    try { setError(''); await action(); } catch (e) { if (e.status === 401) logout(); else setError(e.message); }
  }, [logout]);
  const load = useCallback(() => run(async () => {
    const [incidents, monitors, users] = await Promise.all(['/incidents', '/monitors', '/users'].map((p) => api(p, token)));
    setData({ incidents, monitors, users });
    setVersion((v) => v + 1);
  }), [run, token]);

  useEffect(() => {
    const socket = io({ auth: { token } });
    socket.on('connect', load);
    socket.on('changed', load);
    load();
    return () => socket.close();
  }, [load, token]);

  const submit = (path) => (e) => {
    e.preventDefault();
    const form = e.target;
    run(async () => { await api(path, token, 'POST', Object.fromEntries(new FormData(form))); form.reset(); });
  };

  return (
    <main>
      <header className="row">
        <h1>IncidentIQ</h1>
        <span className="muted">{me.name} ({me.role})</span>
        <button onClick={logout}>Log out</button>
      </header>
      {error && <p className="error">{error}</p>}

      <h2>Monitors</h2>
      {lead && (
        <form className="row" onSubmit={submit('/monitors')}>
          <input name="name" placeholder="Name" required />
          <input name="url" type="url" placeholder="https://example.com" required />
          <button>Add monitor</button>
        </form>
      )}
      <ul>
        {data.monitors.map((m) => (
          <li className="card row" key={m.id}>
            <span className={`tag ${m.status}`}>{m.status}</span>
            <span className="title">{m.name}</span>
            <span className="muted">{m.url}</span>
            {lead && <button onClick={() => run(() => api(`/monitors/${m.id}`, token, 'DELETE'))}>Remove</button>}
          </li>
        ))}
      </ul>

      <h2>Incidents</h2>
      <form className="row" onSubmit={submit('/incidents')}>
        <input name="title" placeholder="What is broken?" required />
        <select name="severity" defaultValue="medium">
          {['critical', 'high', 'medium', 'low'].map((s) => <option key={s}>{s}</option>)}
        </select>
        <button>Report incident</button>
      </form>
      <ul>
        {data.incidents.map((i) => <Incident key={i.id} incident={i} users={data.users} me={me} token={token} version={version} run={run} />)}
      </ul>

      {me.role === 'admin' && (
        <>
          <h2>Team</h2>
          <ul>
            {data.users.map((u) => (
              <li className="card row" key={u.id}>
                <span className="title">{u.name}</span>
                {u.role === 'admin' ? <span className="muted">admin</span> : (
                  <select value={u.role} onChange={(e) => run(() => api(`/users/${u.id}`, token, 'PATCH', { role: e.target.value }))}>
                    <option>developer</option>
                    <option>manager</option>
                  </select>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

function App() {
  const [session, setSession] = useState(() => JSON.parse(sessionStorage.getItem('session') || 'null'));
  const save = useCallback((s) => {
    if (s) sessionStorage.setItem('session', JSON.stringify(s));
    else sessionStorage.removeItem('session');
    setSession(s);
  }, []);
  const logout = useCallback(() => save(null), [save]);
  return session ? <Dashboard session={session} logout={logout} /> : <Login onLogin={save} />;
}

createRoot(document.getElementById('root')).render(<App />);

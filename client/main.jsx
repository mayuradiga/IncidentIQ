import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import { api } from './api.js';
import { Incidents, Monitors, Overview, Settings, StatusPage, Team } from './pages.jsx';
import './style.css';

const PAGES = { overview: ['Overview', Overview], incidents: ['Incidents', Incidents], monitors: ['Monitors', Monitors], team: ['Team', Team], settings: ['Settings', Settings] };

function Login({ onLogin }) {
  const [isNew, setNew] = useState(false);
  const [error, setError] = useState('');
  const [demo, setDemo] = useState(null);
  useEffect(() => { api('/config', '').then((c) => setDemo(c.demo)).catch(() => {}); }, []);
  const tryDemo = () => api('/login', '', 'POST', demo).then(onLogin).catch((e) => setError(e.message));
  async function send(e) {
    e.preventDefault();
    try {
      onLogin(await api(isNew ? '/register' : '/login', '', 'POST', Object.fromEntries(new FormData(e.target))));
    } catch (err) { setError(err.message); }
  }
  return (
    <form className="card login" onSubmit={send}>
      <h1>IncidentIQ</h1>
      <p className="muted">Monitor services. Respond to incidents.</p>
      {isNew && <input name="name" placeholder="Name" required />}
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password (8+ characters)" minLength="8" required />
      <button>{isNew ? 'Create account' : 'Log in'}</button>
      <button type="button" className="link" onClick={() => { setNew(!isNew); setError(''); }}>
        {isNew ? 'I already have an account' : 'Create a new account'}
      </button>
      {demo && <button type="button" className="ghost" onClick={tryDemo}>Try the demo</button>}
      {demo && <p className="muted">Demo account: {demo.email} / {demo.password}</p>}
      <a href="#/status">View public status page</a>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function Dashboard({ session, logout, page, toggleTheme }) {
  const { token } = session;
  const [data, setData] = useState({ incidents: [], monitors: [], users: [], stats: null });
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  const me = data.users.find((u) => u.id === session.user.id) || session.user;

  const run = useCallback(async (action) => {
    try { setError(''); await action(); } catch (e) { if (e.status === 401) logout(); else setError(e.message); }
  }, [logout]);
  const load = useCallback(() => run(async () => {
    const [incidents, monitors, users, stats] = await Promise.all(['/incidents', '/monitors', '/users', '/analytics'].map((p) => api(p, token)));
    setData({ incidents, monitors, users, stats });
    setVersion((v) => v + 1);
  }), [run, token]);

  useEffect(() => {
    const socket = io({ auth: { token } });
    socket.on('connect', load);
    socket.on('changed', load);
    load();
    return () => socket.close();
  }, [load, token]);

  const pages = Object.keys(PAGES).filter((p) => p !== 'settings' || me.role === 'admin');
  const current = pages.includes(page) ? page : 'overview';
  const [title, Page] = PAGES[current];
  return (
    <div className="shell">
      <nav>
        <h2>IncidentIQ</h2>
        {pages.map((p) => <a key={p} href={`#/${p}`} className={p === current ? 'active' : ''}>{PAGES[p][0]}</a>)}
        <a href="#/status">Status page</a>
        <span className="grow" />
        <span className="muted">{me.name} ({me.role})</span>
        <button className="ghost" onClick={toggleTheme}>Light / dark</button>
        <button className="ghost" onClick={logout}>Log out</button>
      </nav>
      <main>
        <h1>{title}</h1>
        {error && <p className="error">{error}</p>}
        <Page data={data} me={me} token={token} run={run} version={version} />
      </main>
    </div>
  );
}

function App() {
  const [session, setSession] = useState(() => JSON.parse(sessionStorage.getItem('session') || 'null'));
  const [hash, setHash] = useState(location.hash);
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark');
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme); }, [theme]);
  const save = useCallback((s) => {
    if (s) sessionStorage.setItem('session', JSON.stringify(s));
    else sessionStorage.removeItem('session');
    setSession(s);
  }, []);
  const logout = useCallback(() => save(null), [save]);
  const page = hash.replace('#/', '');
  if (page === 'status') return <StatusPage />;
  if (!session) return <Login onLogin={save} />;
  return <Dashboard session={session} logout={logout} page={page} toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />;
}

createRoot(document.getElementById('root')).render(<App />);

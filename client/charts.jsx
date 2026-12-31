// Small hand-made SVG and CSS charts, so there is no chart library to explain.
import React from 'react';

export function Bars({ items }) {
  const most = Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="bars">
      {items.map((i) => (
        <div key={i.label} className="column">
          <b>{i.count}</b>
          <span className={`fill ${i.label}`} style={{ height: `${(i.count / most) * 100}px` }} />
          <span className="muted">{i.label}</span>
        </div>
      ))}
    </div>
  );
}

export function ResponseChart({ history }) {
  if (history.length < 2) return <p className="muted">The graph appears after two checks (about a minute).</p>;
  const max = Math.max(100, ...history.map((h) => h.ms));
  const x = (i) => (i / (history.length - 1)) * 600;
  const y = (ms) => 90 - (ms / max) * 80;
  const line = history.map((h, i) => `${x(i)},${y(h.ms)}`).join(' ');
  return (
    <figure>
      <svg viewBox="0 0 600 100" preserveAspectRatio="none" role="img" aria-label="Response time">
        <polygon className="area" points={`0,100 ${line} 600,100`} />
        <polyline className="line" points={line} />
      </svg>
      <figcaption className="muted">Response time · latest {history[history.length - 1].ms} ms · highest {Math.max(...history.map((h) => h.ms))} ms</figcaption>
    </figure>
  );
}

export function UptimeStrip({ history }) {
  return (
    <div className="strip">
      {history.map((h, i) => <span key={i} className={h.up ? 'up' : 'down'} title={`${new Date(h.checked_at).toLocaleTimeString()}: ${h.up ? 'up' : 'down'}`} />)}
    </div>
  );
}

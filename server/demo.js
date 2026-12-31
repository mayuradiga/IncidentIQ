import bcrypt from 'bcryptjs';

// A public account for visitors. It is only a developer, so it cannot manage
// monitors, roles or alert settings. Enabled with DEMO_LOGIN=true.
export const DEMO = { email: 'demo@example.com', password: 'demo-visitor' };

// Account recovery for the owner: whoever controls the server settings can name
// an existing account as admin with ADMIN_EMAIL. The public demo never qualifies.
export async function promoteAdmin(db, email) {
  const wanted = email?.trim().toLowerCase();
  if (!wanted || wanted === DEMO.email) return;
  const rows = await db.query(`UPDATE users SET role = 'admin' WHERE email = $1 RETURNING id`, [wanted]);
  console.log(rows.length ? 'ADMIN_EMAIL: account is now admin' : 'ADMIN_EMAIL: no account with that email');
}

export async function setupDemo(db, enabled) {
  if (!enabled) return db.query('DELETE FROM users WHERE email = $1 AND NOT EXISTS (SELECT 1 FROM events WHERE user_id = users.id) AND NOT EXISTS (SELECT 1 FROM incidents WHERE assignee_id = users.id)', [DEMO.email]);
  await db.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ('Demo visitor', $1, $2, 'developer')
     ON CONFLICT (email) DO NOTHING`,
    [DEMO.email, await bcrypt.hash(DEMO.password, 10)]);
}

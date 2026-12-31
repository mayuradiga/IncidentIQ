// One small wrapper so the same SQL runs on a local embedded Postgres (PGlite)
// and on a hosted Postgres (when DATABASE_URL is set).
import { readFile } from 'node:fs/promises';

export async function createDb(dataDir) {
  let query, exec, close;
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    // Hosted databases close idle connections; without this handler that crashes Node.
    pool.on('error', (e) => console.error('Database connection dropped:', e.message));
    query = async (sql, params) => (await pool.query(sql, params)).rows;
    exec = (sql) => pool.query(sql);
    close = () => pool.end();
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = new PGlite(dataDir); // undefined = in memory (used by tests)
    query = async (sql, params) => (await lite.query(sql, params)).rows;
    exec = (sql) => lite.exec(sql);
    close = () => lite.close();
  }
  await exec(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
  return { query, close };
}

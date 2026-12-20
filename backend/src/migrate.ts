import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** Applies migrations/*.sql in name order, once each. Files manage their own transaction. */
export async function migrate(databaseUrl: string, dir?: string): Promise<string[]> {
  const migDir = dir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    // serialise concurrent deploys
    await client.query('SELECT pg_advisory_lock(727001)');
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const f of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await client.query(fs.readFileSync(path.join(migDir, f), 'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [f]);
      applied.push(f);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    await client.end();
  }
  return applied;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { config } = await import('./config.js');
  const a = await migrate(config.databaseUrl);
  console.log(a.length ? `Applied: ${a.join(', ')}` : 'Database up to date');
}

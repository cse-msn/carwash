import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

// Starts a REAL PostgreSQL server for the test run (no mocks), on a throw-away data dir.
let pgInstance: EmbeddedPostgres | undefined;
let dir = '';

export async function setup() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carwash-pg-'));
  const port = 54329;
  pgInstance = new EmbeddedPostgres({ databaseDir: path.join(dir, 'data'), user: 'postgres', password: 'postgres', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
  await pgInstance.initialise();
  await pgInstance.start();
  await pgInstance.createDatabase('carwash_test');
  process.env.DATABASE_URL = `postgres://postgres:postgres@localhost:${port}/carwash_test`;
  process.env.STORAGE_DRIVER = 'local';
  process.env.STORAGE_DIR = path.join(dir, 'files');
  const { migrate } = await import('../src/migrate.js');
  await migrate(process.env.DATABASE_URL);
}
export async function teardown() {
  await pgInstance?.stop();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

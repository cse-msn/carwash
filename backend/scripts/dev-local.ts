// LOCAL DEVELOPMENT ONLY: embedded PostgreSQL (persistent in ./.devdb) + dummy data + API on :3000 for the Android emulator.
import fs from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

if (process.env.NODE_ENV === 'production') throw new Error('dev-local must not run in production');
const dir = path.resolve('.devdb'); const port = 54330; const fresh = !fs.existsSync(path.join(dir, 'data'));
const pg = new EmbeddedPostgres({ databaseDir: path.join(dir, 'data'), user: 'postgres', password: 'postgres', port, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase('carwash_dev');
process.env.DATABASE_URL = `postgres://postgres:postgres@localhost:${port}/carwash_dev`;
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_DIR = path.join(dir, 'files');
process.env.PUBLIC_BASE_URL = 'http://10.0.2.2:3000'; // photo URLs must be reachable from the emulator
const { migrate } = await import('../src/migrate.js');
await migrate(process.env.DATABASE_URL);
const { seedDummy } = await import('./seed-dev.js');
await seedDummy();
const { createApp } = await import('../src/app.js');
const { createStorage } = await import('../src/storage/index.js');
const { startScheduler } = await import('../src/jobs.js');
const storage = createStorage();
const server = createApp(storage).listen(3000, () => console.log('DEV API ready on :3000 (emulator: http://10.0.2.2:3000)'));
startScheduler(storage);
const stop = async () => { server.close(); await pg.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);

import { createApp } from './app.js';
import { createStorage } from './storage/index.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { pool } from './db.js';
import { startScheduler } from './jobs.js';

await migrate(config.databaseUrl);
const storage = createStorage();
const server = createApp(storage).listen(config.port, () => console.log(`API listening on :${config.port}`));
const timer = startScheduler(storage);
const stop = () => { clearInterval(timer); shutdown(); };
const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

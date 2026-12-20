// Creates the first Super Admin from env vars. Safe to re-run (does nothing if an admin exists).
import { hashPassword } from '../src/auth/passwords.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { normalizeMobile } from '../src/util/normalize.js';

const { SUPER_ADMIN_NAME: name, SUPER_ADMIN_MOBILE: m, SUPER_ADMIN_PASSWORD: pw } = process.env;
const mobile = m ? normalizeMobile(m) : null;
if (!name || !mobile || !pw || pw.length < 10) { console.error('Set SUPER_ADMIN_NAME, SUPER_ADMIN_MOBILE and SUPER_ADMIN_PASSWORD (>= 10 chars)'); process.exit(1); }
const n = (await pool.query('SELECT count(*)::int n FROM admin_users')).rows[0].n;
if (n > 0) console.log('An admin already exists; nothing to do.');
else {
  await pool.query(`INSERT INTO admin_users(name,mobile_number,password_hash,role) VALUES($1,$2,$3,'SUPER_ADMIN')`, [name, mobile, await hashPassword(pw)]);
  console.log('Super Admin created.');
}
await pool.end();
void config;

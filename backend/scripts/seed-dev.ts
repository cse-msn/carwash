// DEVELOPMENT ONLY – inserts DUMMY data (fake names, numbers 9000000xxx). Refuses to run in production.
import { hashPassword } from '../src/auth/passwords.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';

export async function seedDummy(db = pool) {
  const pw = await hashPassword('Test@12345');
  await db.query(`INSERT INTO admin_users(name,mobile_number,password_hash,role) VALUES ('Dummy Super Admin','9000000001',$1,'SUPER_ADMIN') ON CONFLICT DO NOTHING`, [pw]);
  await db.query(`INSERT INTO admin_users(name,mobile_number,password_hash,role,permissions) VALUES ('Dummy Limited Admin','9000000002',$1,'ADMIN','{"customers":true}') ON CONFLICT DO NOTHING`, [pw]);
  for (let i = 1; i <= 7; i++) {
    await db.query(`INSERT INTO employees(name,mobile_number,password_hash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [`Dummy Employee ${i}`, `900000010${i}`, pw]);
  }
  await db.query(`INSERT INTO societies(society_name,address) VALUES ('Dummy Heights','Pune'),('Dummy Gardens','Pune') ON CONFLICT DO NOTHING`);
  const soc = (await db.query('SELECT society_id, society_name FROM societies')).rows;
  const sid = (n: string) => soc.find((s) => s.society_name === n).society_id;
  let k = 0;
  for (const [society, buildings] of [['Dummy Heights', ['B1', 'B2', 'B3', 'B4']], ['Dummy Gardens', ['A', 'B']]] as const) {
    for (const b of buildings) for (const flat of ['101', '202']) {
      k++;
      const mobile = `90000${String(20000 + k)}`;
      const exists = (await db.query('SELECT 1 FROM customers WHERE mobile_number=$1 UNION ALL SELECT 1 FROM vehicles WHERE registration_number=$2', [mobile, `MH12DM${String(1000 + k)}`])).rowCount;
      if (exists) continue;
      const c = await db.query(`INSERT INTO customers(customer_name,mobile_number,society_id,building_number,flat_number) VALUES ($1,$2,$3,$4,$5) RETURNING customer_id`,
        [`Dummy Customer ${k}`, mobile, sid(society), b, flat]);
      await db.query(`INSERT INTO vehicles(customer_id,registration_number,make,model) VALUES ($1,$2,'Dummy','Car')`, [c.rows[0].customer_id, `MH12DM${String(1000 + k)}`]);
      await db.query(`INSERT INTO customer_reminder_preferences(customer_id) VALUES ($1)`, [c.rows[0].customer_id]);
      await db.query(`INSERT INTO customer_subscriptions(customer_id,package_id,negotiated_price,complimentary_allowance,start_date) VALUES ($1,(SELECT package_id FROM packages WHERE package_name=$2),$3,$4,'2026-12-01')`,
        [c.rows[0].customer_id, k % 2 ? 'Basic' : 'Premium', k % 2 ? 1200 : 1500, k % 2 ? 1 : 4]);
    }
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed-dev.ts')) {
  if (config.isProd) { console.error('Refusing to seed dummy data in production'); process.exit(1); }
  await seedDummy();
  console.log('Dummy data seeded (logins: admin 9000000001 / employee 9000000101, password Test@12345)');
  await pool.end();
}

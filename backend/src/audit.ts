import type { Db } from './db.js';
export async function audit(db: Db, adminId: number | null, action: string, recordType: string, recordId: string | number | null, previous: unknown, next: unknown) {
  await db.query(
    'INSERT INTO audit_logs(admin_id,action,record_type,record_id,previous_value,new_value) VALUES($1,$2,$3,$4,$5,$6)',
    [adminId, action, recordType, recordId === null ? null : String(recordId), previous === undefined ? null : JSON.stringify(previous), next === undefined ? null : JSON.stringify(next)],
  );
}

import {getPool} from './connection.js';

export const telcoghCapacityIncidents='mysteryhub_operations.telcogh_capacity_incidents';
export async function telcoghCapacityStorage(db:Pick<NonNullable<ReturnType<typeof getPool>>,'query'>) {
  return Boolean((await db.query('SELECT to_regclass($1) AS installed',[telcoghCapacityIncidents])).rows[0]?.installed);
}

export async function recordTelcoghCapacity(paused:boolean,observedAt:Date) {
  const db=getPool();
  if(!db||!await telcoghCapacityStorage(db))return;
  if(paused) {
    await db.query(`INSERT INTO ${telcoghCapacityIncidents}(paused_at)
      SELECT $1 WHERE NOT EXISTS(SELECT 1 FROM ${telcoghCapacityIncidents} WHERE recovered_at>=$1)
      ON CONFLICT ((true)) WHERE recovered_at IS NULL DO NOTHING`,[observedAt]);
  }else {
    await db.query(`UPDATE ${telcoghCapacityIncidents} SET recovered_at=$1
      WHERE recovered_at IS NULL AND paused_at<$1`,[observedAt]);
  }
}

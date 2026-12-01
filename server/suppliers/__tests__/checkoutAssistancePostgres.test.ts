import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {getPool,initDatabase} from '../../db/connection.js';
import {assertSafeTestDatabase} from '../../utils/environment.js';
import {lockAssistedRecipient} from '../../db/assistedOrderConcurrency.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {guestCheckoutId} from '../../services/directCheckoutRecovery.js';
import {requestAssistance,listAssistance,assistanceForOrder,updateAssistance,ensureNoConflictingPayment,resolveAssistance} from '../../services/checkoutAssistance.js';
import {paymentOrder} from './paymentFixtures.js';

const url=process.env.MYSTERY_ASSISTANCE_POSTGRES_URL;
test('native checkout assistance migration and durable payment-safe cases',{skip:!url},async t=>{
 assert.equal(process.env.DATABASE_URL,undefined);
 assertSafeTestDatabase({NODE_ENV:'test',DATABASE_URL:url,MYSTERY_TEST_DATABASE_OPT_IN:'true'});
 Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:url,DATABASE_SSL:'false',MYSTERY_TEST_DATABASE_OPT_IN:'true'});
 const db=getPool()!;
 try {
  assert.equal((await db.query("SELECT to_regclass('public.users') AS table_name")).rows[0].table_name,null);
  assert.equal((await db.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper,false);
  await initDatabase();
  assert.equal((await db.query("SELECT to_regclass('mysteryhub_operations.checkout_assistance') AS table_name")).rows[0].table_name,null);
  const sql=readFileSync('server/db/checkoutAssistance.sql','utf8');
  await db.query(sql);await db.query(sql);
  assert.equal((await db.query("SELECT relrowsecurity FROM pg_class WHERE oid='mysteryhub_operations.checkout_assistance'::regclass")).rows[0].relrowsecurity,true);
  for(const role of ['anon','authenticated','service_role']){
   const {exists}=(await db.query('SELECT EXISTS(SELECT FROM pg_roles WHERE rolname=$1)',[role])).rows[0];
   if(exists)assert.equal((await db.query("SELECT has_table_privilege($1,'mysteryhub_operations.checkout_assistance','SELECT') AS can_read",[role])).rows[0].can_read,false);
  }
  await db.query("INSERT INTO users(id,name,password_hash,role) VALUES('assist-admin','Synthetic Admin','fixture','admin'),('assist-customer','Synthetic Customer','fixture','customer')");
  const payload={productId:'at-1gb',recipient:'0261234567',reason:'verification_required',requestKey:randomUUID()};
  let guest:string;
  await t.test('guest retries share one request, safe authoritative quote and no financial state',async()=>{
   const rows=await Promise.all(Array.from({length:5},()=>requestAssistance(payload,null)));
   guest=rows[0].reference;
   assert.match(guest,/^MH-HELP-[A-F0-9]{16}$/);
   assert.equal(new Set(rows.map(r=>r.reference)).size,1);
   assert.equal(rows[0].minor,499);
   assert.equal((await listAssistance(0)).length,1);
   assert.equal((await db.query('SELECT count(*)::int AS n FROM orders')).rows[0].n,0);
   await assert.rejects(requestAssistance(payload,'assist-customer'),/changed/);
   assert.equal((await assistanceForOrder(guest,'at-1gb','+233261234567',null)).recipient,'+233261234567');
  });
  await t.test('verified guest identity anchors a pending order; manual fulfillment stays blocked after late success',async()=>{
   const attemptKey=randomUUID();
   const original=paymentOrder({id:guestCheckoutId(attemptKey)!,user_id:null,network:'airteltigo',product_id:'at-1gb',recipient_phone:'+233261234567',
     payment_reference:'MH_PAY_AIRTELTIGO_1796140800000_120000'});
   await OrdersStore.createOrder(original);
   const recorded=await requestAssistance({...payload,requestKey:randomUUID(),attemptKey},null);
   assert.equal(recorded.orderReference,original.public_reference);
   await assert.rejects(assistanceForOrder(recorded.reference,'at-1gb','+233261234567',null),/status follow-up/);
   await assert.rejects(ensureNoConflictingPayment('at-1gb','+233261234567'),/existing payment/);
   await db.query("UPDATE orders SET payment_status='success',status='paid',paid_at=now() WHERE id=$1",[original.id]);
   await assert.rejects(ensureNoConflictingPayment('at-1gb','+233261234567'),/existing payment/);
   await assert.rejects(assistanceForOrder(recorded.reference,'at-1gb','+233261234567',null),/status follow-up/);
   const forged=await requestAssistance({...payload,requestKey:randomUUID(),orderReference:original.public_reference},'assist-customer');
   assert.equal(forged.orderReference,null);
   await updateAssistance('assist-admin',recorded.reference,'follow_up');
   assert.equal((await listAssistance(0)).find(row=>row.reference===recorded.reference)?.state,'follow_up');
   await assert.rejects(updateAssistance('assist-admin',recorded.reference,'resolved'),/Invalid/);
  });
  await t.test('resolution and rollback preserve private history and linked order identity',async()=>{
   const id=(await db.query('SELECT id FROM orders LIMIT 1')).rows[0].id;
   const client=await db.connect();
   try {
    await client.query('BEGIN');await resolveAssistance(guest,id,client);await client.query('ROLLBACK');
    assert.equal((await listAssistance(0)).find(row=>row.reference===guest)?.state,'new');
    await resolveAssistance(guest,id,client);
    assert.equal((await listAssistance(0)).find(row=>row.reference===guest)?.orderId,id);
    await assert.rejects(resolveAssistance(guest,id,client),/changed/);
   }finally{client.release();}
   assert.equal((await db.query('SELECT count(*)::int AS n FROM finance_operations')).rows[0].n,0);
  });
  await t.test('simultaneous external authorization blocks a second automatic order on non-MTN',async()=>{
   const recipient='+233261200321',client=await db.connect();
   const external=paymentOrder({network:'airteltigo',product_id:'at-1gb',recipient_phone:recipient,
     payment_provider:'admin_external',payment_status:'recorded',status:'queued'});
   try {
    await client.query('BEGIN');await lockAssistedRecipient(client,'at-1gb',recipient);
    await OrdersStore.createOrder(external,client);
    const automatic=OrdersStore.createOrder(paymentOrder({network:'airteltigo',product_id:'at-1gb',recipient_phone:recipient}));
    const blocked=assert.rejects(automatic,/assisted order for this bundle/);
    await client.query('COMMIT');
    await blocked;
   }finally{client.release();}
  });
 }finally{await db.end();delete process.env.DATABASE_URL;delete process.env.DATABASE_SSL;delete process.env.MYSTERY_TEST_DATABASE_OPT_IN;}
});

import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import express from 'express';
import pg from 'pg';
import {getPool} from '../../db/connection.js';
import {apiRouter} from '../../routes/api.js';
import {databaseMode} from '../../services/databaseReadiness.js';
import {provisionalAccountsDatabase, provisionalAccountsGate, verifyProvisionalAccounts} from '../../services/provisionalAccounts.js';
import {assertSafeTestDatabase} from '../../utils/environment.js';
import {resolveStorefrontStatus} from '../../../src/utils/storefrontStatus.js';

test('provisional accounts fails closed when flags, merchant policy, or TLS do not match', () => {
  const env = {NODE_ENV:'production', DATABASE_PROVISIONAL_ACCOUNTS:'true', DATABASE_MAINTENANCE:'false',
    DATABASE_EXPECTED_NAME:provisionalAccountsDatabase, PLATFORM_OPERATING_MODE:'DATA_ONLY',
    VITE_WEBSITE_PRESENTATION:'DATA_ONLY_WEBSITE', PAYSTACK_NEW_CHECKOUT_ENABLED:'false',
    DATABASE_URL:'postgresql://unused@fixture.invalid:5432/'+provisionalAccountsDatabase+'?sslmode=verify-full'};
  assert.throws(() => databaseMode({...env, PAYSTACK_NEW_CHECKOUT_ENABLED:'true'}), /disabled new payments/);
  assert.throws(() => databaseMode({...env, DATABASE_MAINTENANCE:'true'}), /isolated database/);
  assert.throws(() => databaseMode(env), /pinned Supabase/);
  assert.throws(() => databaseMode({...env, DATABASE_PROVISIONAL_ACCOUNTS:'false', DATABASE_EXPECTED_NAME:undefined}), /requires provisional accounts mode/);
  assert.equal(databaseMode({...env, DATABASE_PROVISIONAL_ACCOUNTS:'false', DATABASE_MAINTENANCE:'true',
    DATABASE_OFFLINE_STOREFRONT:'true'}).offlineStorefront, true);
  const raw = {provisionalAccounts:true, mode:'DATA_ONLY', databaseAvailable:true, presentation:'DATA_ONLY_WEBSITE', newPaystackPayments:false};
  assert.equal(resolveStorefrontStatus(raw, 'FULL_WEBSITE').presentation, 'DATA_ONLY_WEBSITE');
  assert.equal(resolveStorefrontStatus(raw, undefined).operating.provisionalAccounts,true);
  assert.equal(resolveStorefrontStatus({...raw, newPaystackPayments:true}, undefined).operating.newPaystackPayments,false);
  assert.equal(resolveStorefrontStatus({...raw, databaseAvailable:false}, undefined).operating.revision,'unavailable');
});

test('provisional account HTTP gate excludes all payment, tracking, supplier and staff dispatch', async () => {
  const app = express();
  let ready = true;
  app.use(provisionalAccountsGate(async () => ready), (_req,res) => res.sendStatus(204));
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:'+address.port;
  try {
    for (const [method,path] of [['POST','/api/payments/initialize'],['POST','/api/webhooks/paystack'],['POST','/api/webhooks/success-biz-hub'],
      ['GET','/api/payments/verify/ref'],['GET','/api/orders/lookup/ref'],['GET','/api/finance/wallet'],['GET','/api/admin/orders'],
      ['POST','/api/referrals/capture'],['POST','/api/auth/register/extra'],['POST','/api/paid-delayed-orders']]) {
      assert.equal((await fetch(base+path,{method})).status,503,method+' '+path);
    }
    assert.equal((await fetch(base+'/api/auth/login',{method:'POST'})).status,204);
    assert.equal((await fetch(base+'/api/auth/me')).status,204);
    ready = false;
    assert.equal((await fetch(base+'/api/auth/login',{method:'POST'})).status,503);
    assert.equal((await fetch(base+'/api/auth/me')).status,503);
  } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
});

const ownerUrl = process.env.MYSTERY_PROVISIONAL_ACCOUNTS_OWNER_TEST_URL;
const runtimeUrl = process.env.MYSTERY_PROVISIONAL_ACCOUNTS_RUNTIME_TEST_URL;
test('isolated PostgreSQL accounts use the existing lifecycle and cannot promote an identity', {skip: !ownerUrl || !runtimeUrl}, async () => {
  const env = {NODE_ENV:'test', MYSTERY_TEST_DATABASE_OPT_IN:'true'};
  assertSafeTestDatabase({...env, DATABASE_URL:ownerUrl});
  assertSafeTestDatabase({...env, DATABASE_URL:runtimeUrl});
  const owner = new pg.Client({connectionString:ownerUrl});
  await owner.connect();
  const database = 'mysteryhub_provisional_accounts_test';
  assert.equal((await owner.query('SELECT current_database() AS name')).rows[0].name,database);
  await owner.query(readFileSync('server/db/provisionalAccounts.sql','utf8').replaceAll(provisionalAccountsDatabase,database));
  process.env.DATABASE_URL = runtimeUrl;
  process.env.DATABASE_SSL = 'false';
  process.env.MYSTERY_TEST_DATABASE_OPT_IN = 'true';
  const pool = getPool()!;
  assert.equal(await verifyProvisionalAccounts({
    query: (config: pg.QueryConfig) => pool.query({...config, values:[database,'mh_provisional_runtime']}),
  } as Pick<pg.Pool,'query'>), true);
  const app = express();
  app.use(provisionalAccountsGate(async () => true), express.json());
  app.use('/api', apiRouter);
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:'+address.port+'/api/auth/';
  const call = (path:string, body?:object, token?:string) => fetch(base+path,{
    method:body?'POST':'GET', headers:{...(body?{'content-type':'application/json'}:{}), ...(token?{authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined,
  });
  const details = {name:'Synthetic recovery customer',phone:'0241234567',email:'fixture@example.invalid',password:randomUUID()+'A9'};
  try {
    const responses = await Promise.all([call('register',details),call('register',{...details,phone:'+233241234567'})]);
    assert.deepEqual(responses.map(response=>response.status).sort(),[201,409]);
    const registered = await responses.find(response=>response.status===201)!.json();
    assert.match(registered.user.id,/^usr_p01_/);
    assert.equal(registered.user.role,'customer');
    assert.equal((await call('me',undefined,'obsolete-fixture')).status,401);
    assert.equal((await call('me',undefined,registered.token)).status,200);
    assert.equal((await call('logout',{},registered.token)).status,200);
    assert.equal((await call('me',undefined,registered.token)).status,401);
    const login = await call('login',{identifier:'0241234567',password:details.password});
    assert.equal(login.status,200);
    assert.notEqual((await login.json()).token,registered.token);
    await assert.rejects(pool.query("UPDATE public.users SET role='admin'"), {code:'42501'});
    await assert.rejects(pool.query("CREATE TABLE public.orders (id int)"), {code:'42501'});
    assert.equal((await owner.query("SELECT to_regclass('public.orders') IS NULL AS missing")).rows[0].missing,true);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await pool.end();
    await owner.end();
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_SSL;
    delete process.env.MYSTERY_TEST_DATABASE_OPT_IN;
  }
});

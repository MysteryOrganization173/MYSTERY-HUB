import { commercial } from './commercial.js';
import { access, eligibleRow } from './access.js';
import { financeAction } from './finance.js';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { canonicalGhanaPhone } from '../utils/phone.js';
import {
  account,
  advance,
  balance,
  catalogue,
  confirm,
  emit,
  ensure,
  environment,
  eventTypes,
  gates,
  integer,
  policies,
  post,
  publicOrder,
  purchase,
  requireLive,
  settings,
  settle,
  type Context,
} from './core.js';
import { deposit, evidence, funding, review } from './funding.js';
import { subscribe } from './hooks.js';
import { AdminAuditStore } from '../db/adminAuditStore.js';
import { developerOtpProvider } from '../sms/developerOtp.js';
import { dashboard, adminMetrics } from './metrics.js';
import { supplierReady } from './supplier.js';

export async function history(
  ctx: Context,
  type: string,
  q: any = {},
  cursor?: { more: boolean; limit: number },
) {
  const columns: Record<string, string> = {
    purchases: '*',
    entries: 'id,reference,kind,amount,available_delta,reserved_delta,available,reserved,created_at',
    deposits: 'id,method,amount,fee,instructions,evidence,payer,status,reason,created_at,updated_at',
    deliveries: 'id,event,reference,payload,state,attempts,next_try,last_result,attempt_history,created_at',
  };
  ensure(Object.hasOwn(columns, type), 404, 'not_found', 'Invalid collection.');
  const page = Number(q.page ?? 1);
  ensure(
    integer(page) &&
      page <= 10000 &&
      [q.from, q.to].every(
        (v) => v === undefined || (typeof v === 'string' && Number.isFinite(Date.parse(v))),
      ),
    422,
    'filter',
    'Use ISO dates and a positive page number.',
  );
  const filter = cursor && q.view === 'orders' && type === 'purchases' ? q.outcome : null;
  ensure(
    !filter || (typeof filter === 'string' && /^[a-z_]{1,50}$/.test(filter)),
    422,
    'filter',
    'Choose an order status.',
  );
  const size = cursor?.limit ?? 50;
  const results = await ctx.c.query(
    `SELECT ${columns[type]} FROM mysteryhub_developers.${type} WHERE owner=$1 AND environment=$2 AND epoch=$3
 AND created_at>=coalesce($4::timestamptz,'-infinity') AND created_at<coalesce($5::timestamptz,'infinity') ${filter ? 'AND status=$8' : ''} ORDER BY created_at DESC,id DESC LIMIT $7 OFFSET $6`,
    [
      ctx.owner,
      ctx.env,
      ctx.row.epoch,
      q.from,
      q.to,
      (page - 1) * size,
      size + (cursor ? 1 : 0),
      ...(filter ? [filter] : []),
    ],
  );
  if (cursor && results.rows.length > size) {
    cursor.more = true;
    results.rows.pop();
  }
  if (type === 'entries')
    return results.rows.map((r) => ({
      ...r,
      ...Object.fromEntries(
        ['amount', 'available', 'reserved', 'available_delta', 'reserved_delta'].map((k) => [
          k,
          Number(r[k]),
        ]),
      ),
    }));
  return type === 'purchases' ? results.rows.map(publicOrder) : results.rows;
}
export async function execute(ctx: Context, route: string, b: any, key: string) {
  if (ctx.env === 'live') {
    requireLive(ctx);
    ctx.config.qualified = supplierReady().ready;
  }
  if (ctx.env === 'test') ensure(gates().testApi, 503, 'test_paused', 'Test API paused.');
  await advance(ctx);
  switch (route) {
    case 'ping':
      return { status: 'ok' };
    case 'balance':
      return balance(ctx);
    case 'account':
      return { account_id: ctx.owner, policy: ctx.row.policy };
    case 'networks':
      return { networks: catalogue(ctx).map((p) => p.network) };
    case 'packages':
      return { packages: catalogue(ctx) };
    case 'status': {
      const purchases = catalogue(ctx).some((p) => p.available);
      const verification = ctx.config.verification && (ctx.env === 'test' || purchases);
      const delayed =
        verification && ctx.config.delayed && (ctx.env === 'test' || supplierReady().capabilities.delayed);
      return { purchases, verification, delayed };
    }
    case 'recipients/check':
      return purchase(ctx, b, key, true);
    case 'submit':
      return purchase(ctx, b, key);
    case 'orders':
      return { orders: await history(ctx, 'purchases', b) };
    case 'transactions':
      return { transactions: await history(ctx, 'entries', b) };
    case 'events':
      return { events: await history(ctx, 'deliveries', b) };
  }
  const [, id, action] = route.split('/');
  if (route.startsWith('packages/')) {
    const pkg = catalogue(ctx).find((p) => p.id === id);
    ensure(pkg, 404, 'package_missing', 'Unknown package.');
    return pkg;
  }
  ensure(
    route.startsWith('orders/') && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id),
    404,
    'missing',
    'Unknown operation.',
  );
  if (action === 'confirm') return confirm(ctx, id);
  const o = (
    await ctx.c.query(
      'SELECT * FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND id=$4',
      [ctx.owner, ctx.env, ctx.row.epoch, id],
    )
  ).rows[0];
  ensure(o, 404, 'missing', 'Order not found.');
  return publicOrder(o);
}
export async function consoleAction(ctx: Context, b: any) {
  const { c, owner, env, row, config } = ctx;
  await advance(ctx);
  if (b.action === 'checklist' && env === 'test' && typeof b.hidden === 'boolean') {
    await c.query(
      'UPDATE mysteryhub_developers.accounts SET checklist_hidden=$3 WHERE owner=$1 AND environment=$2 AND checklist_hidden<>$3',
      [owner, env, b.hidden],
    );
    return {};
  }
  if (b.action === 'summary') {
    if (env === 'test' && ['ledger', 'webhooks'].includes(b.view)) {
      const field = b.view === 'ledger' ? 'ledger_visited' : 'webhooks_visited';
      if (!row[field])
        await c.query(
          'UPDATE mysteryhub_developers.accounts SET ' + field + '=true WHERE owner=$1 AND environment=$2',
          [owner, env],
        );
    }
    const cursor = { more: false, limit: b.view === 'overview' ? 4 : 50 };
    ctx.config.qualified = supplierReady().ready;
    const totals = (
      await c.query(
        `SELECT coalesce(sum(CASE WHEN kind='reversal' THEN -amount ELSE amount END) FILTER(WHERE kind IN ('opening','credit','recovery','reversal')),0) AS funded,
 coalesce(sum(amount) FILTER(WHERE kind='capture'),0) AS spent,coalesce(sum(amount) FILTER(WHERE kind='refund'),0) AS refunded FROM mysteryhub_developers.entries WHERE owner=$1 AND environment=$2 AND epoch=$3`,
        [owner, env, row.epoch],
      )
    ).rows[0];
    return {
      ...(b.view === 'overview' ? await dashboard(ctx, b.days) : {}),
      owner,
      balance: balance(ctx),
      totals,
      financial_hold: !!row.financial_hold,
      cursor,
      packages: catalogue(ctx),
      funding: funding(ctx),
      access: access(ctx),
      gates:
        env === 'test'
          ? gates()
          : { ...gates(), live: eligibleRow(row), keys: access(ctx).keys, orders: access(ctx).purchases },
      policy: row.policy,
      terms: row.terms,
      hook: row.hook,
      eventTypes,
      limit: row.spend_limit,
      orders:
        !b.view || ['overview', 'orders', 'playground'].includes(b.view)
          ? await history(ctx, 'purchases', b, cursor)
          : [],
      entries: !b.view || b.view === 'ledger' ? await history(ctx, 'entries', b, cursor) : [],
      deposits: !b.view || b.view === 'balance' ? await history(ctx, 'deposits', b, cursor) : [],
      events: !b.view || b.view === 'webhooks' ? await history(ctx, 'deliveries', b, cursor) : [],
    };
  }
  if (b.action === 'inspect') {
    ensure(
      typeof b.id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(b.id),
      422,
      'invalid_request',
      'Use an order ID.',
    );
    const args = [owner, env, row.epoch, b.id];
    const order = (
      await c.query(
        'SELECT * FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND id=$4',
        args,
      )
    ).rows[0];
    ensure(order, 404, 'missing', 'Order not found.');
    const related = async (table: string, columns: string) =>
      (
        await c.query(
          'SELECT ' +
            columns +
            ' FROM mysteryhub_developers.' +
            table +
            ' WHERE owner=$1 AND environment=$2 AND epoch=$3 AND reference=$4 ORDER BY created_at ASC LIMIT 50',
          args,
        )
      ).rows;
    return {
      order: publicOrder(order),
      events: await related('deliveries', 'id,event,state,created_at'),
      entries: await related('entries', 'id,kind,amount,created_at'),
      requests: (
        await c.query(
          'SELECT id,operation,status,created_at FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment=$2 AND order_id=$3 ORDER BY created_at DESC LIMIT 10',
          [owner, env, b.id],
        )
      ).rows,
    };
  }
  if (b.action === 'terms') {
    ensure(
      env === 'live' && eligibleRow(row) && b.version === gates().terms && b.accepted === true,
      403,
      'terms',
      'Read the current approved terms.',
    );
    await c.query(
      'UPDATE mysteryhub_developers.accounts SET terms=$1,accepted_at=now() WHERE owner=$2 AND environment=$3',
      [b.version, owner, env],
    );
    return {};
  }
  if (env === 'live') requireLive(ctx);
  if (b.action === 'play') {
    ensure(
      env === 'test' &&
        [
          'ping',
          'lookup',
          'package',
          'account',
          'networks',
          'status',
          'packages',
          'balance',
          'recipients/check',
          'submit',
          'orders',
          'transactions',
          'events',
          'confirm',
        ].includes(b.route),
      403,
      'play',
      'Only test operations are available.',
    );
    if (b.route === 'package') {
      ensure(
        typeof b.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(b.id),
        422,
        'invalid_request',
        'Enter a valid package ID.',
      );
      return execute(ctx, 'packages/' + b.id, {}, '');
    }
    if (['confirm', 'lookup'].includes(b.route))
      ensure(
        typeof b.id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(b.id),
        422,
        'invalid_request',
        'Use an order ID.',
      );
    return execute(
      ctx,
      b.route === 'lookup'
        ? 'orders/' + b.id
        : b.route === 'confirm'
          ? 'orders/' + b.id + '/confirm'
          : b.route,
      b.input || {},
      typeof b.key === 'string' ? b.key : '',
    );
  }
  if (b.action === 'deposit') return deposit(ctx, b);
  if (b.action === 'transfer') {
    await evidence(ctx, b);
    return {};
  }
  if (b.action === 'policy') {
    ensure(policies.includes(b.policy), 422, 'policy', 'Select a supported policy.');
    await c.query('UPDATE mysteryhub_developers.accounts SET policy=$1 WHERE owner=$2 AND environment=$3', [
      b.policy,
      owner,
      env,
    ]);
    return {};
  }
  if (b.action === 'hook') return subscribe(ctx, b);
  if (b.action === 'sample') {
    await emit(ctx, 'endpoint.test', randomUUID(), { test: true });
    return {};
  }
  if (b.action === 'replay') {
    ensure(row.hook && gates().hooks, 403, 'disabled', 'Register an endpoint first.');
    const r = await c.query(
      "UPDATE mysteryhub_developers.deliveries SET state='queued',attempts=0,next_try=now() WHERE owner=$1 AND environment=$2 AND epoch=$3 AND id=$4 AND subscription=$5 AND state IN ('delivered','failed')",
      [owner, env, row.epoch, b.id, row.hook.id],
    );
    ensure(r.rowCount, 409, 'closed', 'Replay requires the original subscription and a terminal event.');
    return {};
  }
  ensure(
    env === 'test' && !row.financial_hold && b.action === 'reset' && b.confirm === 'RESET',
    403,
    'reset',
    'Confirm the sandbox reset.',
  );
  const open = await c.query(
    "SELECT * FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment='test' AND epoch=$2 AND financial='reserved' FOR UPDATE",
    [owner, row.epoch],
  );
  for (const o of open.rows) await settle(ctx, o, 'cancelled');
  if (+row.available) await post(ctx, 'reset', +row.available, randomUUID(), owner);
  await c.query(
    "UPDATE mysteryhub_developers.accounts SET epoch=epoch+1 WHERE owner=$1 AND environment='test'",
    [owner],
  );
  await c.query(
    "UPDATE mysteryhub_developers.deliveries SET state='cancelled',next_try=NULL WHERE owner=$1 AND environment='test' AND next_try IS NOT NULL",
    [owner],
  );
  row.epoch++;
  await post(ctx, 'opening', config.opening, randomUUID());
  return {};
}
export async function adminAction(c: PoolClient, actor: string, b: any) {
  const env = environment(b.env);
  if (['commercialList', 'commercialDetail', 'commercialSave'].includes(b.action))
    return commercial(c, actor, b);
  if (b.action === 'finance' || b.action === 'investigate') {
    ensure(
      typeof b.owner === 'string' &&
        (
          await c.query('SELECT 1 FROM mysteryhub_developers.accounts WHERE owner=$1 AND environment=$2', [
            b.owner,
            env,
          ])
        ).rowCount,
      404,
      'account',
      'Select an existing account.',
    );
    const ctx = await account(c, b.owner, env);
    if (b.action === 'finance') return financeAction(ctx, b, actor);
    return (await import('./supplier.js')).investigate(ctx, b, actor);
  }
  if (b.action === 'investigations') return (await import('./supplier.js')).investigationList(c, env, b);
  if (b.action === 'summary') {
    const config = await settings(c, env);
    const cursor = { more: false, limit: 100 };
    const active = (section: string) => !b.section || b.section === section;
    const records = async (table: string, cols: string, order: string) => {
      const rows = (
        await c.query(
          `SELECT ${cols} FROM ${table === 'accounts' ? 'mysteryhub_developers.accounts a' : 'mysteryhub_developers.' + table + ' t JOIN mysteryhub_developers.accounts a USING(owner,environment,epoch)'} JOIN users u ON u.id=owner WHERE environment=$1 ORDER BY ${order} LIMIT 101 OFFSET $2`,
          [env, integer(b.page) && b.page < 10000 ? (b.page - 1) * 100 : 0],
        )
      ).rows;
      if (rows.length > 100) {
        cursor.more = true;
        rows.pop();
      }
      return rows;
    };
    const metrics = active('Overview')
      ? (
          await c.query(
            'SELECT count(*) AS accounts,coalesce(sum(available),0) AS available,coalesce(sum(reserved),0) AS reserved FROM mysteryhub_developers.accounts WHERE environment=$1',
            [env],
          )
        ).rows[0]
      : null;
    return {
      config,
      cursor,
      metrics: metrics ? { ...metrics, ...(await adminMetrics(c, env)) } : {},
      flags: gates(),
      supplier: supplierReady(),
      otp: developerOtpProvider.ready(),
      failures: !active('Readiness')
        ? []
        : (
            await c.query(
              'SELECT failure,created_at FROM mysteryhub_developers.otp_requests WHERE failure IS NOT NULL ORDER BY created_at DESC LIMIT 5',
            )
          ).rows,
      deposits: !active('Deposits')
        ? []
        : await records(
            'deposits',
            't.*,u.name',
            "(t.status IN ('submitted','under_review')) DESC,t.created_at ASC,t.id",
          ),
      orders: !active('API orders')
        ? []
        : await records(
            'purchases',
            't.id,owner,u.name,t.amount,t.cost,t.status,t.financial,t.created_at,t.delayed,t.package,t.supplier_ref',
            't.created_at DESC,t.id DESC',
          ),
      entries: !active('Ledger') ? [] : await records('entries', 't.*,u.name', 't.created_at DESC,t.id DESC'),
      events: !active('Webhooks')
        ? []
        : await records(
            'deliveries',
            't.id,t.event,t.state,t.last_result,t.attempts,t.created_at,u.name',
            't.created_at DESC,t.id DESC',
          ),
      people: !active('Accounts')
        ? []
        : await records(
            'accounts',
            'owner,u.name,a.available,a.reserved,a.spend_limit,a.policy',
            'a.reserved DESC,owner',
          ),
    };
  }
  ensure(
    ['controls', 'review', 'limit', 'resolve'].includes(b.action),
    422,
    'operation',
    'Unsupported operation.',
  );
  let changes: Record<string, unknown> = {};
  if (b.action === 'controls') {
    const note = typeof b.note === 'string' ? b.note.trim() : '';
    ensure(
      note.length <= 160 && !/mh_(test|live)_/i.test(note),
      422,
      'note',
      'Keep the note under 161 characters and omit credentials.',
    );
    const patch: Record<string, any> = {};
    for (const k of [
      'purchases',
      'verified',
      'delayed',
      'automatic',
      'confirmation',
      'verification',
      'manual',
      'paystack',
      'fee',
    ])
      if (typeof b[k] === 'boolean') patch[k] = b[k];
    for (const k of ['price', 'margin', 'limit', 'opening', 'cost'])
      if (b[k] !== undefined) {
        ensure(
          integer(b[k]) && (k !== 'limit' || b[k] <= 100),
          422,
          'amount',
          'Check the positive limits and prices.',
        );
        patch[k] = b[k];
      }
    if (b.receiver) {
      const number = canonicalGhanaPhone(b.receiver.number);
      ensure(
        env === 'live' &&
          gates().manual &&
          number &&
          typeof b.receiver.name === 'string' &&
          b.receiver.name.trim().length >= 3 &&
          b.receiver.name.length <= 90,
        403,
        'receiver',
        'An approved receiving account is required.',
      );
      patch.receiver = { number, name: b.receiver.name.trim() };
    }
    for (const [field, allowed] of [
      ['pausedNetworks', ['mtn']],
      ['pausedPackages', ['mtn-standard-1gb']],
    ] as const) {
      if (b[field] !== undefined) {
        ensure(
          env === 'live' &&
            Array.isArray(b[field]) &&
            b[field].length <= allowed.length &&
            b[field].every((x: string) => allowed.some((a) => a === x)),
          422,
          'product',
          'Check the products and networks.',
        );
        patch[field] = b[field];
      }
    }
    const previous = (
      await c.query('SELECT settings FROM mysteryhub_developers.controls WHERE environment=$1 FOR UPDATE', [
        env,
      ])
    ).rows[0].settings;
    if (b.override) {
      ensure(
        typeof b.override.owner === 'string' &&
          /^[\w-]{1,64}$/.test(b.override.owner) &&
          integer(b.override.price),
        422,
        'price',
        'Provide an account and rate.',
      );
      patch.overrides = { ...previous.overrides, [b.override.owner]: b.override.price };
    }
    const before = { ...(await settings(c, env)) };
    const changedKeys = Object.keys(patch).filter(
      (k) => !['receiver', 'overrides'].includes(k) && before[k] !== patch[k],
    );
    changes = {
      note: note || undefined,
      fields: changedKeys.map((k) => ({ setting: k, before: before[k], after: patch[k] })),
      receiverChanged: !!patch.receiver,
      override: b.override
        ? {
            owner: b.override.owner,
            previous: previous.overrides?.[b.override.owner],
            next: b.override.price,
          }
        : undefined,
    };
    const changed = await c.query(
      'UPDATE mysteryhub_developers.controls SET settings=settings||$1::jsonb,revision=revision+1,updated_at=now() WHERE environment=$2 AND revision=$3',
      [JSON.stringify(patch), env, b.revision],
    );
    ensure(changed.rowCount, 409, 'stale', 'Refresh the controls before saving.');
  } else {
    ensure(typeof b.owner === 'string', 422, 'account', 'Select an account.');
    const ctx = await account(c, b.owner, env);
    if (b.action === 'review') await review(ctx, b, actor);
    if (b.action === 'limit') {
      ensure(b.amount === null || integer(b.amount), 422, 'limit', 'Enter a positive limit.');
      await c.query(
        'UPDATE mysteryhub_developers.accounts SET spend_limit=$1,access_revision=access_revision+1 WHERE owner=$2 AND environment=$3',
        [b.amount, b.owner, env],
      );
    }
    if (b.action === 'resolve') {
      ensure(env === 'test', 403, 'evidence', 'Live resolution requires qualified supplier evidence.');
      const o = (
        await c.query(
          "SELECT * FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment='test' AND epoch=$2 AND id=$3 AND status='under_review' FOR UPDATE",
          [b.owner, ctx.row.epoch, b.id],
        )
      ).rows[0];
      ensure(o, 409, 'missing', 'Select an uncertain simulation.');
      await settle(ctx, o, 'cancelled');
    }
  }
  await AdminAuditStore.record(
    {
      adminUserId: actor,
      action: 'developer.' + b.action,
      entityType: 'developer',
      entityId: b.id || b.owner || env,
      metadata: {
        environment: env,
        decision: b.decision,
        changes,
        requestId: randomUUID(),
        source: 'developer_admin',
        outcome: 'saved',
        revision: b.revision,
        amount: b.amount,
        price: b.price,
        cost: b.cost,
        purchases: b.purchases,
        verified: b.verified,
        delayed: b.delayed,
        manual: b.manual,
        fee: b.fee,
        paystack: b.paystack,
        automatic: b.automatic,
        verification: b.verification,
        confirmation: b.confirmation,
      },
    },
    c,
  );
  return { saved: true };
}

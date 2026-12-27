import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  Download,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { Code } from './Example';
import { testGuide } from './routes';
import { BUSINESS_CONFIG } from '../config/business';
import './workspace.css';

type Row = Record<string, any>;
type Call = (route: string, body: unknown) => Promise<Row>;
type Action = (body: Row, after?: (result: Row) => void) => void;
type Panel = { data: Row; act: Action; env: string };
const money = (n: number) =>
  new Intl.NumberFormat('en-GH', { style: 'currency', currency: 'GHS' }).format(Number(n) / 100);
const time = (value: string) =>
  new Date(value).toLocaleString('en-GB', {
    timeZone: 'Africa/Accra',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const label = (s: string) => s.replaceAll('_', ' ');
const fields = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};
function csv(rows: Row[], file: string) {
  const keys = Object.keys(rows[0]).filter((k) => typeof rows[0][k] !== 'object' || rows[0][k] === null);
  const cell = (s: unknown) =>
    typeof s === 'number'
      ? String(s)
      : '"' +
        String(s ?? '')
          .replace(/^([\s]*[=+@-])/, "'$1")
          .replaceAll('"', '""') +
        '"';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([[keys.join(','), ...rows.map((r) => keys.map((k) => cell(r[k])).join(','))].join('\r\n')], {
      type: 'text/csv',
    }),
  );
  a.download = file + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function CopyField({ value }: { value: string }) {
  const [copied, set] = useState(false);
  return (
    <button
      type="button"
      className="copyField"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set(true);
          setTimeout(() => set(false), 1500);
        } catch {
          prompt('Copy this value', value);
        }
      }}
    >
      {value}
      {copied ? <Check /> : <Copy />}
    </button>
  );
}
function Metric({ title, value }: { title: string; value: ReactNode }) {
  return (
    <div>
      <small>{title}</small>
      <strong>{value}</strong>
    </div>
  );
}
function Stats({ data, env }: { data: Row; env: string }) {
  const [hidden, hide] = useState(false);
  const show = (n: number) => (hidden ? '••••' : money(n));
  return (
    <div className="walletLine">
      <div>
        <small>{env === 'test' ? 'Available · Virtual GHS' : 'Available · Purchasing credit'}</small>
        <strong>{show(data.balance.available_minor)}</strong>
        <button onClick={() => hide(!hidden)}>{hidden ? 'Show amounts' : 'Hide amounts'}</button>
      </div>
      <Metric title="Reserved" value={show(data.balance.reserved_minor)} />
      <Metric title="Funded" value={show(data.totals.funded)} />
      <Metric title="Captured" value={show(data.totals.spent)} />
      <Metric title="Refunded" value={show(data.totals.refunded)} />
    </div>
  );
}
function Records({
  rows,
  title,
  children,
  exportable = true,
}: {
  rows: Row[];
  title: string;
  children?: (r: Row) => ReactNode;
  exportable?: boolean;
}) {
  const [query, set] = useState('');
  const items = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(query.toLowerCase()));
  return (
    <section className="records">
      <div className="rail">
        <h2>{title}</h2>
        {rows.length > 0 && (
          <>
            <label className="lookup">
              <Search />
              <input
                aria-label={'Search ' + title}
                placeholder="Filter this page"
                value={query}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            {exportable && (
              <button disabled={!items.length} onClick={() => csv(items, title)}>
                <Download /> CSV
              </button>
            )}
          </>
        )}
      </div>
      {!items.length && (
        <p>
          {query ? 'No matching records on this page.' : 'No ' + title.toLowerCase() + ' on this page yet.'}
        </p>
      )}
      {items.map((r) => (
        <details key={r.id || r.owner}>
          <summary>
            <span>
              <b>{r.event || r.kind || r.method || r.package_id || r.package || r.name}</b>
              <small>
                {r.created_at ? time(r.created_at) : r.owner} {r.name && r.created_at && ' · ' + r.name}
              </small>
            </span>
            <span className="ref">
              {r.id?.slice(0, 14)}
              {r.id?.length > 14 && '…'}
              <small>{r.financial || r.last_result || r.policy}</small>
            </span>
            <span className="outcome" data-state={r.status || r.state}>
              {label(r.status || r.state || '')}
            </span>
            <strong>
              {r.amount || r.amount_minor
                ? money(r.amount || r.amount_minor)
                : r.available !== undefined
                  ? money(r.available)
                  : ''}
            </strong>
            <ArrowUpRight />
          </summary>
          <div className="inspect">
            {r.id && <CopyField value={r.id} />}
            <dl>
              {Object.entries(r)
                .filter(([k, v]) => k !== 'id' && v != null && typeof v !== 'object')
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>{label(k)}</dt>
                    <dd>{k.endsWith('_at') ? time(String(v)) : String(v)}</dd>
                  </div>
                ))}
            </dl>
            {r.payload && <Code label="Event data" value={JSON.stringify(r.payload, null, 2)} />}
            {children?.(r)}
          </div>
        </details>
      ))}
    </section>
  );
}
function Playground({ data, act }: Panel) {
  const [route, select] = useState('submit'),
    [recipient, phone] = useState('0241234567'),
    [pkg, choose] = useState('test_001'),
    [scenario, set] = useState('success'),
    [key, renew] = useState<string>(crypto.randomUUID()),
    [result, display] = useState<Row>();
  function play(payload: Row) {
    const start = performance.now();
    act({ action: 'play', ...payload }, (r) =>
      display({
        ...r,
        http: r.http ?? (r.success ? 200 : 'No response'),
        elapsed: Math.round(performance.now() - start),
        body: r,
      }),
    );
  }
  const product = data.packages.find((p: Row) => p.id === pkg);
  const post = ['submit', 'recipients/check'].includes(route);
  const input = post ? { recipient, package_id: pkg, scenario, version: product.version } : {};
  const endpoint = route === 'submit' ? 'orders' : route;
  function run() {
    play({ input, route, key });
  }
  return (
    <>
      <div className="labGrid">
        <div>
          <h2>Request</h2>
          <p>Use your signed-in sandbox session. External servers use a test key.</p>
          <label>
            Endpoint
            <select
              value={route}
              onChange={(e) => {
                select(e.target.value);
                display(undefined);
              }}
            >
              {[
                'submit',
                'recipients/check',
                'packages',
                'balance',
                'orders',
                'transactions',
                'events',
                'ping',
                'account',
                'networks',
                'status',
              ].map((k) => (
                <option key={k} value={k}>
                  {['submit', 'recipients/check'].includes(k) ? 'POST' : 'GET'} /
                  {k === 'submit' ? 'orders' : k}
                </option>
              ))}
            </select>
          </label>
          {post && (
            <>
              <label>
                Package
                <select value={pkg} onChange={(e) => choose(e.target.value)}>
                  {data.packages.map((p: Row) => (
                    <option key={p.id} value={p.id}>
                      {p.network} · {p.allowance} · {money(p.amount_minor)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Fictional recipient
                <input inputMode="tel" value={recipient} onChange={(e) => phone(e.target.value)} />
              </label>
              <label>
                Scenario
                <select
                  value={scenario}
                  onChange={(e) => {
                    set(e.target.value);
                    renew(crypto.randomUUID());
                  }}
                >
                  {[
                    'success',
                    'unverified',
                    'delayed',
                    'failed',
                    'timeout',
                    'suspended',
                    'unavailable',
                    'ineligible',
                    'maintenance',
                    'insufficient',
                    'rate_limit',
                    'webhook_retry',
                  ].map((s) => (
                    <option key={s} value={s}>
                      {label(s)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {route === 'submit' && (
            <>
              <label>
                Idempotency-Key
                <input value={key} onChange={(e) => renew(e.target.value)} />
              </label>
              <button onClick={() => renew(crypto.randomUUID())}>
                <RefreshCw />
                New purchase key
              </button>
            </>
          )}
          <button className="action primary" onClick={run}>
            <Play />
            Run request
          </button>
        </div>
        <div>
          <h2>Response</h2>
          {result ? (
            <>
              <div className="rail">
                <b>
                  {result.http} · {result.elapsed} ms
                </b>
                <span>{result.financial || result.code}</span>
              </div>
              <Code label="JSON" value={JSON.stringify(result.body ?? result, null, 2)} />
              {result.status === 'confirmation_required' && (
                <button className="action primary" onClick={() => play({ route: 'confirm', id: result.id })}>
                  Accept delayed delivery
                </button>
              )}
              {result.status === 'verification_pending' && (
                <p>Check status after ten seconds to collect the simulated delivery.</p>
              )}
            </>
          ) : (
            <p>Run the request to see the server response and changes to your virtual funds.</p>
          )}
          {result?.id && (
            <button className="try" onClick={() => play({ route: 'lookup', id: result.id })}>
              Check order status <RefreshCw />
            </button>
          )}
          <Code
            label="Server example · cURL"
            value={
              'curl https://mysterybundlehub.com/api/developers/test/v1/' +
              endpoint +
              ' -H "Authorization: Bearer $MH_TEST_KEY"' +
              (post
                ? ' -H "Content-Type: application/json" -H "Idempotency-Key: ' +
                  (/^[a-zA-Z0-9._-]{8,96}$/.test(key) ? key : 'demo-purchase-001') +
                  '" -d \'' +
                  JSON.stringify(input).replaceAll("'", '\\u0027') +
                  "'"
                : '')
            }
          />
        </div>
      </div>
      <Stats data={data} env="test" />
    </>
  );
}
function Funding({ data, env, act }: Panel) {
  const f = data.funding;
  const [method, choose] = useState(f.paystack ? 'mobile_money' : 'manual'),
    [amount, set] = useState('100.00');
  const minor = /^\d{1,7}(\.\d{1,2})?$/.test(amount)
    ? Number(amount.split('.')[0]) * 100 + Number((amount.split('.')[1] || '').padEnd(2, '0'))
    : 0;
  const fee = f.fee && method === 'mobile_money' ? Math.floor((minor * 2 + 50) / 100) : 0;
  const [focus, open] = useState('');
  const deposit = data.deposits.find((d: Row) => d.id === focus);
  return (
    <>
      <Stats data={data} env={env} />
      <div className="labGrid">
        <div>
          <h2>Add funds</h2>
          {env === 'test' && <p>Simulation only. Never transfer real money.</p>}
          {f.manual || f.paystack ? (
            <>
              <label>
                Funding method
                <select value={method} onChange={(e) => choose(e.target.value)}>
                  {f.paystack && (
                    <>
                      <option value="mobile_money">Paystack · Mobile Money</option>
                      <option value="card">Paystack · Card</option>
                    </>
                  )}
                  {f.manual && <option value="manual">Manual Mobile Money</option>}
                </select>
              </label>
              <label>
                Balance credit (GHS)
                <input inputMode="decimal" value={amount} onChange={(e) => set(e.target.value)} />
              </label>
              <p>
                Processing fee {money(fee)} · Total {money(minor + fee)}
              </p>
              <button
                disabled={minor <= 0}
                className="action primary"
                onClick={() =>
                  act({ action: 'deposit', method, amount: minor, fee }, (r) => {
                    if (r.url) location.assign(r.url);
                    else open(r.id);
                  })
                }
              >
                {method === 'manual'
                  ? 'Get transfer instructions'
                  : env === 'test'
                    ? 'Simulate payment'
                    : 'Continue to Paystack'}
                <ArrowRight />
              </button>
            </>
          ) : (
            <p>Funding opens after commercial authorization.</p>
          )}
        </div>
        <div>
          <h2>{deposit ? 'Deposit details' : 'Purchasing credit'}</h2>
          {deposit ? (
            <>
              <CopyField value={deposit.id} />
              <p>
                {label(deposit.status)} · {money(deposit.amount)}
              </p>
              <Transfer d={deposit} act={act} env={env} />
            </>
          ) : (
            <p>
              Credit covers eligible API purchases. Reservations reduce available funds until delivery or
              release. Review deposits below for receipts and follow-up.
            </p>
          )}
        </div>
      </div>
      <Records title="Deposits" rows={data.deposits} exportable={false}>
        {(d) => <Transfer d={d} act={act} env={env} />}
      </Records>
      <Records title="Statement" rows={data.entries} />
    </>
  );
}
function Transfer({ d, act, env }: { d: Row; act: Action; env: string }) {
  if (d.status === 'pending')
    return (
      <button className="try" onClick={() => act({ action: 'verify_payment', id: d.id })}>
        Verify payment
      </button>
    );
  if (d.status === 'submitted' && env === 'live')
    return (
      <a
        className="try"
        href={BUSINESS_CONFIG.getGeneralWhatsAppUrl('Please check developer deposit ' + d.id)}
      >
        Ask support about this reference
      </a>
    );
  if (d.status !== 'awaiting_transfer')
    return (
      <p>
        {d.reason ||
          (d.status === 'approved'
            ? 'Credited · Keep this reference as your receipt.'
            : 'Awaiting independent review.')}
      </p>
    );
  return (
    <form onSubmit={(e) => act({ action: 'transfer', id: d.id, ...fields(e) })}>
      <p>
        {env === 'test'
          ? 'Use fictional details only.'
          : 'Send the exact amount with this reference. Your network may charge a transfer fee.'}
      </p>
      {[d.instructions.number, d.instructions.name, (d.amount / 100).toFixed(2), d.id].map((value) => (
        <CopyField key={value} value={value} />
      ))}
      <label>
        Sender phone
        <input name="payer" type="tel" required />
      </label>
      <label>
        Transaction ID
        <input name="transaction" required />
      </label>
      <button className="action primary">Submit for review</button>
    </form>
  );
}
function Hooks({ data, act }: Panel) {
  const [secret, show] = useState('');
  useEffect(() => {
    if (!secret) return;
    const t = setTimeout(() => show(''), 120000);
    return () => clearTimeout(t);
  }, [secret]);
  return (
    <>
      <h2>Event delivery</h2>
      <p>Events are recorded locally. A subscription sends only selected events to your HTTPS receiver.</p>
      {data.gates.hooks ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            act({ action: 'hook', url: fd.get('url'), events: fd.getAll('event') }, (r) => show(r.secret));
          }}
        >
          <label>
            HTTPS endpoint
            <input type="url" name="url" required defaultValue={data.hook?.url} />
          </label>
          <div className="switches">
            {data.eventTypes.map((event: string) => (
              <label key={event}>
                <input
                  type="checkbox"
                  name="event"
                  defaultChecked={data.hook?.events.includes(event) ?? true}
                  value={event}
                />
                {event}
              </label>
            ))}
          </div>
          <button className="action primary">
            {data.hook ? 'Replace subscription and rotate secret' : 'Subscribe'}
          </button>
        </form>
      ) : (
        <p>
          Outbound delivery is paused. Inspect local events and simulate retry behavior in the playground.
        </p>
      )}
      {secret && (
        <div className="inspect">
          <p>Save this secret now. Hidden after two minutes.</p>
          <CopyField value={secret} />
          <button onClick={() => show('')}>Dismiss</button>
        </div>
      )}
      {data.hook && <button onClick={() => act({ action: 'hook', url: '' })}>Remove endpoint</button>}
      <button className="try" onClick={() => act({ action: 'sample' })}>
        Create test event
      </button>
      <Records rows={data.events} title="Webhook events" exportable={false}>
        {(e) =>
          e.state === 'failed' || e.state === 'delivered' ? (
            <button className="action" onClick={() => act({ action: 'replay', id: e.id })}>
              Replay
            </button>
          ) : null
        }
      </Records>
    </>
  );
}
function Operations({ data, env, act }: Panel) {
  const [section, set] = useState('Overview');
  const cfg = data.config;
  const controls = [
    'purchases',
    'verified',
    'verification',
    'delayed',
    'confirmation',
    'automatic',
    'manual',
    'paystack',
    'fee',
  ];
  const names = [
    'Enable purchases',
    'Verified recipients',
    'Verification operating',
    'Delayed delivery',
    'Allow confirmation',
    'Allow automatic delay',
    'Manual funding',
    'Automated funding',
    'Mobile Money fee (2%)',
  ];
  const queue = data.deposits.filter((d: Row) => ['submitted', 'under_review'].includes(d.status));
  return (
    <>
      <div className="tabs">
        {['Overview', 'Deposits', 'API orders', 'Ledger', 'Accounts', 'Pricing & controls', 'Webhooks'].map(
          (s) => (
            <button key={s} aria-pressed={section === s} onClick={() => set(s)}>
              {s}
            </button>
          ),
        )}
      </div>
      {section === 'Overview' && (
        <>
          <div className="walletLine">
            <Metric title="Purchasing accounts" value={data.metrics.accounts} />
            <Metric title="Available" value={money(data.metrics.available)} />
            <Metric title="Reserved" value={money(data.metrics.reserved)} />
            <Metric title="Reviews on page" value={queue.length} />
          </div>
          <div className="labGrid">
            <section>
              <h2>Operational readiness</h2>
              {Object.entries({ ...data.flags, ...data.supplier, otp: data.otp })
                .filter(([, v]) => typeof v === 'boolean')
                .map(([k, v]) => (
                  <div className="line" key={k}>
                    {label(k)}
                    <b className={v ? 'good' : ''}>{v ? 'Ready' : 'Disabled'}</b>
                  </div>
                ))}
              {!data.supplier.ready && (
                <p>
                  Live TELCOGH orders require an approved mapping, sufficient supplier funds, credentials and
                  resale permission.
                </p>
              )}
              {data.failures.map((x: Row, i: number) => (
                <p key={i}>
                  SMS · {x.failure} · {time(x.created_at)}
                </p>
              ))}
            </section>
            <section>
              <h2>Needs attention</h2>
              <button className="try" onClick={() => set('Deposits')}>
                {queue.length} deposit reviews <ArrowRight />
              </button>
              <button className="try" onClick={() => set('API orders')}>
                {data.orders.filter((o: Row) => o.financial === 'reserved').length} reserved orders{' '}
                <ArrowRight />
              </button>
              <p>Latest page · {env === 'test' ? 'Virtual balances' : 'Live purchasing liabilities'}</p>
              <h3>Recent orders</h3>
              {data.orders.slice(0, 5).map((o: Row) => (
                <div key={o.id} className="line">
                  <span>
                    {o.name}
                    <small>{label(o.status)}</small>
                  </span>
                  {money(o.amount)}
                </div>
              ))}
            </section>
          </div>
        </>
      )}
      {section === 'Deposits' && (
        <Records title="Deposit queue" rows={data.deposits} exportable={false}>
          {(d) =>
            ['submitted', 'under_review'].includes(d.status) && (
              <form
                onSubmit={(e) => {
                  const b = fields(e);
                  if (confirm(b.decision + ' · ' + d.id + ' · ' + money(d.amount) + ' · ' + env + '?'))
                    act({
                      ...b,
                      action: 'review',
                      owner: d.owner,
                      id: d.id,
                      amount: Number(b.amount),
                      matched: b.matched === 'on',
                    });
                }}
              >
                <p>
                  Receiver {d.instructions.name} · {d.instructions.number}. Independently check the incoming
                  transfer, sender, timestamp and reference before crediting.
                </p>
                <label>
                  Decision
                  <select name="decision">
                    <option value="under_review">Hold for review</option>
                    <option value="rejected">Reject</option>
                    <option value="approve">Approve credit</option>
                  </select>
                </label>
                <label>
                  Matched transaction ID
                  <input name="transaction" />
                </label>
                <label>
                  Sender in international format
                  <input name="payer" />
                </label>
                <label>
                  Received pesewas
                  <input type="number" name="amount" />
                </label>
                <label>
                  Reason for hold or rejection
                  <input name="reason" />
                </label>
                <label>
                  <input type="checkbox" name="matched" /> I independently verified this transfer and its
                  owner
                </label>
                <button className="action primary">Confirm decision</button>
              </form>
            )
          }
        </Records>
      )}
      {section === 'API orders' && (
        <Records title="API orders" rows={data.orders}>
          {(o) =>
            o.status === 'under_review' &&
            env === 'test' && (
              <button className="try" onClick={() => act({ action: 'resolve', owner: o.owner, id: o.id })}>
                Release simulated hold
              </button>
            )
          }
        </Records>
      )}
      {section === 'Ledger' && <Records title="Ledger" rows={data.entries} />}
      {section === 'Webhooks' && <Records title="Delivery activity" rows={data.events} />}
      {section === 'Accounts' && (
        <Records title="Accounts" rows={data.people} exportable={false}>
          {(u) => (
            <form
              onSubmit={(e) => {
                const v = fields(e);
                act({ action: 'limit', owner: u.owner, amount: v.limit ? Number(v.limit) : null });
              }}
            >
              <label>
                Rolling 24-hour cap in pesewas
                <input name="limit" defaultValue={u.spend_limit} type="number" min={1} />
              </label>
              <button className="action">Set limit</button>
            </form>
          )}
        </Records>
      )}
      {section === 'Pricing & controls' && (
        <form
          key={cfg.revision}
          onSubmit={(e) => {
            const b = fields(e);
            const settings: Row = { action: 'controls', revision: cfg.revision };
            for (const k of controls) settings[k] = b[k] === 'on';
            for (const k of ['price', 'margin', 'cost', 'limit', 'opening'])
              if (b[k]) settings[k] = Number(b[k]);
            if (b.number) settings.receiver = { number: b.number, name: b.name };
            if (b.owner) settings.override = { owner: b.owner, price: Number(b.override) };
            if (confirm('Publish ' + env + ' settings and invalidate outstanding quotes?')) act(settings);
          }}
        >
          <div className="labGrid">
            <div>
              <h2>{env === 'live' ? 'MTN standard · 1 GB' : 'Demo North · 1 GB'}</h2>
              <p>
                Revision {cfg.revision} · {time(cfg.updated_at)} · Integer pesewas
              </p>
              {Object.entries({
                price: 'Developer rate',
                margin: 'Minimum gross margin',
                cost: 'Verified acquisition cost',
                limit: 'Maximum delayed orders',
                ...(env === 'test' ? { opening: 'Virtual opening balance' } : {}),
              }).map(([k, v]) => (
                <label key={k}>
                  {v}
                  <input type="number" name={k} defaultValue={cfg[k]} min={1} />
                </label>
              ))}
              {(!cfg.cost || cfg.price < cfg.cost + cfg.margin) && (
                <p>Live purchases require a verified cost and sufficient margin.</p>
              )}
              <details>
                <summary>Individual rate</summary>
                <label>
                  Account ID
                  <input name="owner" />
                </label>
                <label>
                  Override in pesewas
                  <input name="override" type="number" />
                </label>
              </details>
            </div>
            <div>
              <h2>Service controls</h2>
              <div className="switches">
                {controls.map((k, i) => (
                  <label key={k}>
                    <input type="checkbox" name={k} defaultChecked={!!cfg[k]} />
                    {names[i]}
                  </label>
                ))}
              </div>
              {env === 'live' && (
                <>
                  <p>Commercial authorization and infrastructure gates also apply.</p>
                  <label>
                    Approved MoMo number
                    <input name="number" disabled={!data.flags.manual} defaultValue={cfg.receiver?.number} />
                  </label>
                  <label>
                    Registered name
                    <input name="name" disabled={!data.flags.manual} defaultValue={cfg.receiver?.name} />
                  </label>
                </>
              )}
            </div>
          </div>
          <button className="action primary">Review and publish</button>
        </form>
      )}
    </>
  );
}
export function Workspace({
  tab,
  env,
  api,
  children,
}: {
  tab: string;
  env: string;
  api: Call;
  children?: ReactNode;
}) {
  const admin = tab === 'admin';
  const [data, save] = useState<Row>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [page, jump] = useState(1),
    [message, tell] = useState('');
  const running = useRef(false);
  const route = admin ? 'admin/developers/operations' : 'developers/workspace';
  const password = useRef<HTMLInputElement>(null);
  const act: Action = async (body, after) => {
    if (running.current) return;
    running.current = true;
    wait(true);
    fail('');
    tell('');
    try {
      if (body.action !== 'summary') {
        const response = await api(route, {
          ...body,
          env,
          password:
            admin || ['terms', 'deposit', 'hook', 'policy', 'sample', 'replay'].includes(body.action)
              ? password.current?.value
              : undefined,
        });
        if (password.current) password.current.value = '';
        after?.(response);
        if (body.action !== 'play') tell('Updated successfully.');
      }
      try {
        save(await api(route, { env, action: 'summary', page }));
      } catch (err) {
        fail(
          (body.action === 'summary' ? '' : 'Request completed. Refresh to update the figures. ') +
            (err as Error).message,
        );
      }
    } catch (err) {
      const e = err as Error & { status?: number; code?: string };
      if (body.action === 'play')
        after?.({
          http: e.status,
          code: e.code,
          error: e.status ? e.message : 'Outcome unknown. Check orders before retrying with the same key.',
        });
      else fail(e.message);
    } finally {
      running.current = false;
      wait(false);
    }
  };
  useEffect(() => {
    act({ action: 'summary' });
  }, [page]);
  const panel = { data: data!, act, env };
  return (
    <div className="commerce">
      <div className="rail">
        {env === 'test' ? (
          <span className="good">Sandbox · Virtual money</span>
        ) : (
          <b>Live · Commercial access</b>
        )}
        <button onClick={() => act({ action: 'summary' })} disabled={busy}>
          <RefreshCw />
          {busy ? 'Updating…' : 'Refresh'}
        </button>
      </div>
      {env === 'live' && (
        <label>
          Current password for sensitive changes
          <input type="password" ref={password} autoComplete="current-password" />
        </label>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {data && (
        <fieldset disabled={busy}>
          {admin ? (
            <Operations {...panel} />
          ) : (
            <>
              {env === 'live' && (!data.gates.live || data.terms !== data.gates.terms) && (
                <section className="inspect">
                  <h2>Live access</h2>
                  <p>
                    Production requires approved commercial terms, payment permissions and qualified packages.
                  </p>
                  {data.gates.live && (
                    <>
                      <a className="try" href={data.gates.termsUrl}>
                        Read commercial terms
                      </a>
                      <button
                        onClick={() => act({ action: 'terms', version: data.gates.terms, accepted: true })}
                      >
                        Accept {data.gates.terms}
                      </button>
                    </>
                  )}
                </section>
              )}
              {tab === 'overview' && (
                <>
                  <Stats data={data} env={env} />
                  <div className="rail">
                    <a className="action primary" href={env === 'test' ? '#playground' : '#balance'}>
                      {env === 'test' ? 'Open playground' : 'Purchasing balance'}
                      <ArrowRight />
                    </a>
                    <a href="#keys">Manage keys</a>
                    <a href={testGuide}>Integration guide ↗</a>
                  </div>
                  <Records title="Recent orders" rows={data.orders.slice(0, 4)} exportable={false} />
                  <Records
                    title="Package catalogue"
                    rows={data.packages.map((p: Row) => ({
                      ...p,
                      package: p.network + ' · ' + p.allowance,
                      status: p.available ? 'available' : 'paused',
                    }))}
                  />
                </>
              )}
              {tab === 'balance' && <Funding {...panel} />}
              {tab === 'orders' && (
                <Records title="Order history" rows={data.orders}>
                  {(o) => (
                    <>
                      {o.status === 'confirmation_required' && env === 'test' && (
                        <button
                          className="action primary"
                          onClick={() => act({ action: 'play', route: 'confirm', id: o.id })}
                        >
                          Accept delivery that may take several days
                        </button>
                      )}
                      {data.events
                        .filter((e: Row) => e.reference === o.id)
                        .reverse()
                        .map((e: Row) => (
                          <div key={e.id} className="line">
                            <Clock />
                            {label(e.event)}
                            <small>{time(e.created_at)}</small>
                          </div>
                        ))}
                    </>
                  )}
                </Records>
              )}
              {tab === 'playground' &&
                (env === 'test' ? (
                  <Playground {...panel} />
                ) : (
                  <p>Switch to Test to run simulated purchases.</p>
                ))}
              {tab === 'webhooks' && <Hooks {...panel} />}
              {tab === 'settings' && (
                <>
                  <h2>Recipient policy</h2>
                  <p>
                    Automatic acceptance permits delayed delivery that can take several days. Service
                    restrictions still apply.
                  </p>
                  <div className="tabs">
                    {['verified_only', 'confirm_unverified', 'accept_delayed'].map((policy) => (
                      <button
                        key={policy}
                        aria-pressed={policy === data.policy}
                        onClick={() => {
                          if (policy !== 'accept_delayed' || confirm('Allow automatic delayed purchases?'))
                            act({ action: 'policy', policy });
                        }}
                      >
                        {label(policy)}
                      </button>
                    ))}
                  </div>
                  {env === 'test' && (
                    <details>
                      <summary>Reset sandbox</summary>
                      <p>
                        Release holds, archive current test records and restore the virtual opening balance.
                      </p>
                      <button
                        className="try"
                        onClick={() =>
                          act({ action: 'reset', confirm: prompt('Type RESET to archive your test data.') })
                        }
                      >
                        Reset sandbox
                      </button>
                    </details>
                  )}
                </>
              )}
            </>
          )}
          {['admin', 'orders', 'webhooks', 'balance'].includes(tab) && (
            <div className="rail">
              <button disabled={page === 1} onClick={() => jump(page - 1)}>
                ← Previous
              </button>
              Page {page}
              <button
                disabled={
                  !Object.values(data).some((v) => Array.isArray(v) && v.length >= (admin ? 100 : 50))
                }
                onClick={() => jump(page + 1)}
              >
                Next →
              </button>
            </div>
          )}
        </fieldset>
      )}
      {children}
    </div>
  );
}

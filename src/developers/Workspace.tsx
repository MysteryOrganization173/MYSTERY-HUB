import './phase32.css';
import { Commercial } from './Commercial';
import { Finance } from './Finance';
import { Investigation } from './Investigation';
import { AmountPrivacy, useAmounts, readPrivacy, ReviewAmounts } from './AmountPrivacy';
import { errors as recovery } from './contracts';
import { money, decimal, pesewas, depositFee } from '../../shared/developerMoney';
import { Playground } from './Playground';
import { Directory } from './Directory';
import { download } from './snippets';
import {
  KeyRound,
  Eye,
  EyeOff,
  Webhook,
  Circle,
  ListChecks,
  Plus,
  ChartNoAxesCombined,
  Smartphone,
  CreditCard,
  Landmark,
} from 'lucide-react';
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

export type Row = Record<string, any>;
type Call = (route: string, body: unknown) => Promise<Row>;
type Action = (body: Row, after?: (result: Row) => void) => void;
export type Panel = { data: Row; act: Action; env: string };
const time = (value: string) =>
  new Date(value).toLocaleString('en-GB', {
    timeZone: 'Africa/Accra',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const label = (s: string) => String(s).replaceAll('_', ' ');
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
  const { hidden, money } = useAmounts();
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
          {query
            ? 'No matching records on this page.'
            : (
                {
                  'Deposit queue': 'No deposits awaiting review.',
                  Statement: 'Your transaction history will appear here after funding or a purchase.',
                  Ledger: 'No balance movements in this environment.',
                  'Recent orders': 'Your first purchase will appear here.',
                  'Order history': 'No orders in this period.',
                  'API orders': 'No API orders yet.',
                  'Webhook events': 'Create a test event to inspect the payload.',
                  'Request log': 'Run an API request to see diagnostics here.',
                } as Record<string, string>
              )[title] || 'No records for this selection.'}
        </p>
      )}
      {items.map((r) => (
        <details key={r.id || r.owner}>
          <summary>
            <span>
              <b>
                {r.event ||
                  r.kind ||
                  (r.method && label(r.method)) ||
                  (r.package_id && r.package_id + ' · •••• ' + r.recipient_suffix) ||
                  r.package ||
                  r.name}
              </b>
              <small>
                {r.created_at ? time(r.created_at) : r.owner}{' '}
                {r.name && !r.operation && r.created_at && ' · ' + r.name}
              </small>
            </span>
            <span className="ref">
              {r.id?.slice(0, 14)}
              {r.id?.length > 14 && '…'}
              <small>{r.financial || r.last_result || (r.policy && label(r.policy))}</small>
            </span>
            <span className="outcome" data-state={r.status || r.state}>
              {label(r.status || r.state || '')}
            </span>
            <strong>
              {r.amount || r.amount_minor
                ? money(r.amount || r.amount_minor)
                : typeof r.available !== 'boolean' && r.available !== undefined
                  ? money(r.available)
                  : ''}
            </strong>
            <ArrowUpRight />
          </summary>
          <div className="inspect">
            {r.id && <CopyField value={r.id} />}
            {r.reference && <CopyField value={r.reference} />}
            {title === 'Deposit queue' && children?.(r)}
            <dl>
              {Object.entries(r)
                .filter(
                  ([k, v]) =>
                    !['id', 'epoch', 'environment', 'reviewer'].includes(k) &&
                    v != null &&
                    typeof v !== 'object',
                )
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>{label(k)}</dt>
                    <dd>
                      {k.endsWith('_at')
                        ? time(String(v))
                        : [
                              'amount',
                              'amount_minor',
                              'cost',
                              'fee',
                              'available',
                              'reserved',
                              'reserved_delta',
                              'available_delta',
                              'spend_limit',
                            ].includes(k)
                          ? money(String(v))
                          : String(v)}
                    </dd>
                  </div>
                ))}
            </dl>
            {r.payload && !hidden && <Code label="Event data" value={JSON.stringify(r.payload, null, 2)} />}
            {title !== 'Deposit queue' && children?.(r)}
          </div>
        </details>
      ))}
    </section>
  );
}
function methodName(op: string) {
  const path = op === 'submit' ? 'orders' : op;
  return (
    (op === 'submit' || op === 'recipients/check' || op.endsWith('/confirm') ? 'POST' : 'GET') + ' /' + path
  );
}
export function Requests({ rows }: { rows: Row[] }) {
  const [filter, set] = useState('All');
  return (
    <div className="commerce">
      <div className="pills">
        {['All', 'Errors', 'Successful'].map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => set(f)}>
            {f}
          </button>
        ))}
      </div>
      <Records
        title="Request log"
        rows={rows
          .filter((r) => filter === 'All' || (filter === 'Errors') === r.status >= 400)
          .map((r) => ({
            ...r,
            name: methodName(r.operation),
            state: r.status,
            status: 'HTTP ' + r.status,
            last_result: r.duration_ms != null ? r.duration_ms + ' ms' : r.prefix,
          }))}
      >
        {(r) => (
          <>
            {r.code && (
              <p>
                {recovery.find((x) => x[1] === r.code)?.[2] ||
                  'Check the request and its order status before retrying.'}
              </p>
            )}
            {r.order_id && (
              <a className="try" href={'#orders/' + r.order_id}>
                Inspect order <ArrowRight />
              </a>
            )}
            <button onClick={() => download('request', r)}>
              <Download /> Save diagnostics
            </button>
          </>
        )}
      </Records>
    </div>
  );
}
function Orders({ data, env, act, api, initialOrder }: Panel & { api: Call; initialOrder?: string }) {
  const { hidden, money } = useAmounts();
  const [id, open] = useState(initialOrder || ''),
    [detail, save] = useState<Row>(),
    [error, fail] = useState('');
  useEffect(() => {
    if (!id) return;
    let current = true;
    save(undefined);
    fail('');
    api('developers/workspace', { env, action: 'inspect', id })
      .then((d) => {
        if (current) save(d);
      })
      .catch((e) => {
        if (current) fail(e.message);
      });
    return () => {
      current = false;
    };
  }, [id, data, env, api]);
  const o = detail?.order;
  return (
    <>
      {id && (
        <section className="timeline">
          <div className="rail">
            <h2>Order details</h2>
            <a className="try" href="#orders" onClick={() => open('')}>
              Close
            </a>
          </div>
          {error ? (
            <p role="alert">{error}</p>
          ) : !o ? (
            <p>Loading order…</p>
          ) : (
            <>
              <CopyField value={id} />
              <h3>
                {label(o.status)} · {money(o.amount_minor)}
              </h3>
              <p>
                {o.network ? o.network + ' · ' + o.allowance : o.package_id} · •••• {o.recipient_suffix} ·{' '}
                {label(o.financial)} · {time(o.created_at)}
              </p>
              <p>
                {o.delayed ? 'Delayed verification · Delivery can take several days.' : 'Standard delivery'}{' '}
                {o.confirmed_at && ' · Confirmed ' + time(o.confirmed_at)}
              </p>
              <div className="nextStep">
                <strong>{label(o.eligibility_status || 'Eligibility unknown')}</strong>
                <p>
                  {(
                    {
                      accepted: 'Awaiting submission. Please keep your order reference.',
                      confirmation_required:
                        Date.parse(o.confirmation_expires_at) > Date.now()
                          ? 'Review delivery times before giving consent.'
                          : 'Quote expired. Request a new quote before purchasing.',
                      under_review: 'The provider outcome is uncertain. Do not place this purchase again.',
                      verification_pending: 'Verification is pending. Check this order again later.',
                      processing: 'Processing is in progress. Monitor this reference.',
                      queued: 'Waiting for supplier submission. Keep the current reference.',
                      delivered: 'Delivery confirmed. Reconcile the receipt with your ledger.',
                      refunded: 'Funds were restored. Check the matching ledger entries.',
                      failed: 'Review your ledger before starting a new purchase.',
                      cancelled: 'This purchase was cancelled.',
                    } as Record<string, string>
                  )[o.status] || label(o.next_action || 'Check order status')}
                </p>
                <small>Last status update {time(o.updated_at)}</small>
                {o.last_observed_at && <small>Last provider observation {time(o.last_observed_at)}</small>}
                {o.external_reference && <CopyField value={o.external_reference} />}
                <CopyField value={o.status} />
                <a
                  className="try"
                  href={BUSINESS_CONFIG.getGeneralWhatsAppUrl('Please review developer order ' + o.id)}
                >
                  Contact support about this order
                </a>
              </div>
              {o.status === 'confirmation_required' && (
                <div className="consent">
                  <b>Unverified recipient</b>
                  <p>
                    Delivery may take several days. Confirm by {time(o.confirmation_expires_at)}. If you
                    decline, let the quote expire without charge.
                  </p>
                  {env === 'live' && Date.parse(o.confirmation_expires_at) > Date.now() && (
                    <p>
                      Send POST /orders/{o.id}/confirm from your authorized server only after customer
                      consent.
                    </p>
                  )}
                  {hidden ? (
                    <ReviewAmounts />
                  ) : (
                    env === 'test' &&
                    (Date.now() < Date.parse(o.confirmation_expires_at) ? (
                      <button
                        className="action primary"
                        onClick={() =>
                          act({ action: 'play', route: 'confirm', id }, (r) => {
                            if (r.error) fail(r.error);
                          })
                        }
                      >
                        Accept delay and purchase · {money(o.amount_minor)}
                      </button>
                    ) : (
                      <a className="try" href="#playground">
                        Expired · Get a new quote
                      </a>
                    ))
                  )}
                </div>
              )}
              {o.financial === 'reserved' && (
                <p>Funds are held. Check this order again before making another purchase.</p>
              )}
              <h3>Timeline</h3>
              {[...detail!.entries, ...detail!.events, ...detail!.requests]
                .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
                .map((e) => (
                  <div key={e.id} className="line">
                    <Clock />
                    <span>
                      {e.operation
                        ? methodName(e.operation) + ' · HTTP ' + e.status
                        : e.kind
                          ? label(e.kind) + ' · ' + money(e.amount)
                          : label(e.event) + ' · ' + label(e.state)}
                    </span>
                    {e.operation && <CopyField value={e.id} />}
                    <small>{time(e.created_at)}</small>
                  </div>
                ))}
              <button onClick={() => download('order-' + id, detail)}>
                <Download /> Save order history
              </button>
            </>
          )}
        </section>
      )}
      <Records title="Order history" rows={data.orders}>
        {(r) => (
          <a className="try" href={'#orders/' + r.id}>
            Inspect timeline <ArrowRight />
          </a>
        )}
      </Records>
      {!data.orders.length && env === 'test' && (
        <a className="try" href="#playground">
          Simulate a purchase <ArrowRight />
        </a>
      )}
    </>
  );
}
function Balance({ data, env, compact = false }: { data: Row; env: string; compact?: boolean }) {
  const { hidden, hide } = useAmounts();
  const value = (n: number) => (hidden ? '••••••' : money(n));
  return (
    <section className={'vault ' + env}>
      <svg className="traces" viewBox="0 0 440 200" aria-hidden="true">
        <defs>
          <linearGradient id="wire">
            <stop stopColor="#00eda3" stopOpacity="0" />
            <stop offset=".62" stopColor="#32ffc7" />
            <stop offset="1" stopColor="#00e69b" stopOpacity=".14" />
          </linearGradient>
        </defs>
        {Array.from({ length: 16 }, (_, i) => (
          <path
            key={i}
            d={
              'M0 ' +
              (115 + i * 5) +
              ' L100 ' +
              (115 + i * 5) +
              ' Q123 ' +
              (115 + i * 5) +
              ' 138 ' +
              (99 + i * 5) +
              ' L214 ' +
              (23 + i * 5) +
              ' Q228 ' +
              (9 + i * 5) +
              ' 248 ' +
              (9 + i * 5) +
              ' H440'
            }
            fill="none"
            stroke="url(#wire)"
            strokeWidth={i % 5 === 0 ? 1.5 : 0.65}
            opacity={i % 5 === 0 ? 0.85 : 0.32}
          />
        ))}
        {[0, 5, 10, 15].map((i) => (
          <g key={i} transform={'translate(' + (196 + i * 3) + ' ' + (41 + i * 2) + ')'}>
            <circle r="7" fill="#28f6af" opacity=".14" />
            <circle r="2.4" fill="#9affe1" />
          </g>
        ))}
      </svg>
      <div className="vaultContent">
        <button
          className="hide"
          aria-label={hidden ? 'Show amounts' : 'Hide amounts'}
          onClick={() => hide(!hidden)}
        >
          {env === 'test' ? 'Available · Virtual funds' : 'Available purchasing credit'}{' '}
          {hidden ? <EyeOff /> : <Eye />}
        </button>
        <strong>{value(data.balance.available_minor)}</strong>
        {!compact && (
          <div className="vaultActions">
            {(env === 'test' || (data.gates.live && data.terms === data.gates.terms)) &&
              (data.funding.paystack || data.funding.manual) && (
                <a href="#balance" className="action primary">
                  <Plus />
                  Add funds
                </a>
              )}
            <a href="#ledger">
              View ledger <ArrowUpRight />
            </a>
          </div>
        )}
      </div>
      <div className="totals">
        <Metric title="Reserved" value={value(data.balance.reserved_minor)} />
        <Metric title="Funded" value={value(data.totals.funded)} />
        <Metric title="Captured" value={value(data.totals.spent)} />
        <Metric title="Refunded" value={value(data.totals.refunded)} />
      </div>
    </section>
  );
}
function Overview({ data, env, act, setDays }: Panel & { setDays: (n: number) => void }) {
  const { money } = useAmounts();
  const { usage } = data;
  const { series, health, requests, days } = data;
  const [selected, point] = useState<number>();
  const sum = (key: string) => series.reduce((n: number, d: Row) => n + Number(d[key]), 0);
  const orders = sum('orders'),
    delivered = sum('delivered');
  const chart = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.now() - (days - 1 - i) * 86400000);
    return {
      orders: 0,
      delivered: 0,
      ...series.find((x: Row) => x.day === date.toISOString().slice(0, 10)),
      label: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    };
  });
  const max = Math.max(1, ...chart.map((x) => x.orders));
  const steps: [string, boolean, string][] = [
    ['Verify your phone', true, 'settings'],
    ['Accept test terms', true, 'settings'],
    ['Create a test key', health.key_created, 'keys'],
    ['Call the API with a test key', health.requested, testGuide],
    ['Simulate a purchase', health.purchased, 'playground'],
    ['Check your ledger', health.ledger, 'ledger'],
    ['Explore events', health.webhooks, 'webhooks'],
  ];
  const done = steps.filter((s) => s[1]).length;
  return (
    <>
      <Balance data={data} env={env} />
      {env === 'test' && health.hidden && (
        <button className="try" onClick={() => act({ action: 'checklist', hidden: false })}>
          Show integration checklist · {done}/7
        </button>
      )}
      {env === 'test' && !health.hidden && (
        <details className="launchList" open={!health.ordered}>
          <summary>
            <span>
              <ListChecks /> Integration checklist
            </span>
            <span>
              {done} / 7 <progress max={7} value={done} />
            </span>
          </summary>
          <div>
            {steps.map(([name, ok, to]) => (
              <a key={name} href={to === testGuide ? testGuide : '#' + to} className={ok ? 'complete' : ''}>
                {ok ? <Check /> : <Circle />}
                {name}
                {!ok && <ArrowUpRight />}
              </a>
            ))}
          </div>
          <button className="try" onClick={() => act({ action: 'checklist', hidden: true })}>
            Dismiss checklist
          </button>
        </details>
      )}
      <div className="insights">
        <section>
          <div className="rail">
            <h2>Activity</h2>
            <div className="pills">
              {[1, 7, 30].map((n) => (
                <button
                  key={n}
                  aria-pressed={days === n}
                  onClick={() => {
                    point(undefined);
                    setDays(n);
                  }}
                >
                  {n === 1 ? 'Today' : n + ' days'}
                </button>
              ))}
            </div>
          </div>
          <div className="numbers">
            <Metric title="Orders" value={orders} />
            <Metric title="Delivered" value={orders ? Math.round((delivered * 100) / orders) + '%' : '—'} />
            <Metric title="Requests" value={usage.requests} />
            <Metric title="Purchases" value={money(sum('spent'))} />
          </div>
          {orders > 0 ? (
            <>
              <div className="spark" aria-label="Order counts in Ghana time">
                {chart.map((d, i) => (
                  <button
                    key={i}
                    aria-label={d.label + ', ' + d.orders + ' orders, ' + d.delivered + ' delivered'}
                    onMouseEnter={() => point(i)}
                    onFocus={() => point(i)}
                    onClick={() => point(i)}
                  >
                    <span style={{ height: Math.max(2, (100 * d.orders) / max) + '%' }}>
                      <i style={{ height: (d.orders ? (100 * d.delivered) / d.orders : 0) + '%' }} />
                    </span>
                    <small>{i === 0 || i === days - 1 || days === 7 ? d.label : ''}</small>
                  </button>
                ))}
              </div>
              <small className="legend">
                {selected !== undefined
                  ? chart[selected]?.label +
                    ' · ' +
                    chart[selected]?.orders +
                    ' orders · ' +
                    chart[selected]?.delivered +
                    ' delivered'
                  : 'Green shows deliveries within each group of orders.'}
              </small>
            </>
          ) : (
            <div className="await">
              <ChartNoAxesCombined />
              <h3>No orders in this period</h3>
              {env === 'test' && (
                <a className="try" href="#playground">
                  Run a test order <ArrowRight />
                </a>
              )}
            </div>
          )}
          <details className="scope">
            <summary>
              {usage.external} API · {usage.playground} Playground
            </summary>
            <small>
              {usage.successful} successful · {usage.failures} failed · {usage.limited} rate limited ·{' '}
              {usage.unresolved} without a final response
            </small>
            <p>
              Admitted requests only, in Ghana time. Requests blocked before admission are excluded.
              Diagnostics are a separate, limited sample.
            </p>
          </details>
          {usage.partial && (
            <small>
              Request reporting began {time(health.reporting_since)}. Earlier totals are unavailable.
            </small>
          )}
        </section>
        <section className="systems">
          <h2>Integration health</h2>
          {(
            [
              ['keys', 'Active keys', health.keys, KeyRound],
              ['orders', 'Awaiting settlement', health.outstanding, Clock],
              ['webhooks', 'Failed deliveries', health.failed_hooks, Webhook],
              ['settings', 'Recipient policy', label(data.policy), ShieldCheck],
            ] as const
          ).map(([dest, title, value, Icon]) => (
            <a href={'#' + dest} key={dest}>
              <Icon />
              <span>{title}</span>
              <b>{value}</b>
            </a>
          ))}
          <a className="try" href={env === 'test' ? '#playground' : testGuide}>
            {env === 'test' ? 'Open playground' : 'Integration guide'}
            <ArrowRight />
          </a>
        </section>
      </div>
      <Records title="Recent orders" rows={data.orders.slice(0, 4)} exportable={false}>
        {(o) => (
          <a className="try" href={'#orders/' + o.id}>
            View order <ArrowRight />
          </a>
        )}
      </Records>
      {requests.length > 0 && (
        <section>
          <div className="rail">
            <h2>Recent requests</h2>
            <a className="try" href="#requests">
              Inspect requests <ArrowRight />
            </a>
          </div>
          {requests.slice(0, 3).map((r: Row) => (
            <div className="line" key={r.id}>
              <code>{methodName(r.operation)}</code>
              <small>
                {time(r.created_at)} · HTTP {r.status}
              </small>
            </div>
          ))}
        </section>
      )}
      <Records
        title="Package catalogue"
        rows={data.packages.map((p: Row) => ({
          ...p,
          package: p.network + ' · ' + p.allowance,
          status: p.available ? 'available' : 'paused',
        }))}
      />
    </>
  );
}
function Funding({ data, act, env, ledger }: { ledger: boolean } & Panel) {
  const [method, choose] = useState(data.funding.paystack ? 'mobile_money' : 'manual'),
    [amount, set] = useState('100'),
    [focus, open] = useState(''),
    [receipt, issued] = useState<Row>();
  const { hidden, money } = useAmounts();
  const updateAmount = (value: string) => {
    set(value);
    open('');
    issued(undefined);
  };
  const restricted = env === 'live' && (!data.gates.live || data.terms !== data.gates.terms);
  const options = restricted ? {} : data.funding,
    minor = pesewas(amount),
    fee = depositFee(minor || 0, method, options.fee);
  const deposit = data.deposits.find((d: Row) => d.id === focus);
  return (
    <>
      <Balance data={data} env={env} compact />
      {!ledger && (
        <>
          {options.manual || options.paystack ? (
            <section className="funding">
              <h2>Add funds</h2>
              <div className="methods">
                {(
                  [
                    ['mobile_money', 'Mobile Money', 'Paystack', Smartphone],
                    ['card', 'Card', 'Paystack', CreditCard],
                    ['manual', 'Manual MoMo', 'Transfer & review', Landmark],
                  ] as const
                ).map(
                  ([id, name, sub, Icon]) =>
                    (id === 'manual' ? options.manual : options.paystack) && (
                      <button
                        key={id}
                        aria-pressed={method === id}
                        onClick={() => {
                          choose(id);
                          open('');
                          issued(undefined);
                        }}
                      >
                        <Icon />
                        <span>
                          {name}
                          <small>{sub}</small>
                        </span>
                        {method === id && <Check />}
                      </button>
                    ),
                )}
              </div>
              <div className="labGrid">
                <div>
                  <label>
                    Purchasing credit (GHS)
                    <input
                      value={amount}
                      inputMode="decimal"
                      onChange={(e) => updateAmount(e.target.value)}
                    />
                  </label>
                  <div className="shortcuts">
                    {[10, 20, 50, 100, 200].map((n) => (
                      <button
                        key={n}
                        aria-pressed={minor === n * 100}
                        onClick={() => updateAmount(String(n))}
                      >
                        GH₵{n}
                      </button>
                    ))}
                  </div>
                  {!minor && (
                    <p className="warning">
                      Enter an amount between GH₵0.01 and GH₵1,000,000.00 with up to two decimals.
                    </p>
                  )}
                  <p>
                    {env === 'test'
                      ? 'Simulation only. Never transfer real money.'
                      : method === 'manual'
                        ? 'Your network may charge a transfer fee.'
                        : 'Continue to secure payment with Paystack.'}
                  </p>
                </div>
                <section className="breakdown">
                  {['Purchasing credit', 'Processing fee', 'Total payable'].map((t, i) => (
                    <div className="line" key={t}>
                      {t}
                      <strong>{minor ? money([minor, fee, minor + fee][i]) : '—'}</strong>
                    </div>
                  ))}
                  {hidden && <ReviewAmounts />}
                  <button
                    disabled={!minor || hidden}
                    className="action primary"
                    onClick={() =>
                      act({ action: 'deposit', method, amount: minor, fee }, (r) => {
                        if (r.url) location.assign(r.url);
                        else {
                          issued(r);
                          open(r.id);
                        }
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
                </section>
              </div>
              {receipt?.status === 'approved' && (
                <div className="notice" role="status">
                  <Check /> {money(receipt.amount)} added to your virtual balance. Available now{' '}
                  {money(data.balance.available_minor)}.<CopyField value={receipt.id} />
                </div>
              )}
              {deposit?.method === 'manual' && (
                <section className="inspect">
                  <h3>Manual transfer · {money(deposit.amount)}</h3>
                  <p>{label(deposit.status)}</p>
                  <Transfer d={deposit} act={act} env={env} />
                </section>
              )}
            </section>
          ) : (
            <p>Funding is currently closed. You can still inspect your statement.</p>
          )}
          <Records title="Deposits" rows={data.deposits} exportable={false}>
            {(d) => !restricted && <Transfer d={d} act={act} env={env} />}
          </Records>
        </>
      )}
      {ledger ? (
        <Records title="Statement" rows={data.entries} />
      ) : (
        <a className="try" href="#ledger">
          View statement <ArrowRight />
        </a>
      )}
    </>
  );
}
function Transfer({ d, act, env }: { d: Row; act: Action; env: string }) {
  const { hidden, money } = useAmounts();
  if (['disputed', 'reversed'].includes(d.status))
    return <p>Funding {label(d.status)}. Check your ledger and contact support with this reference.</p>;
  if (['pending', 'failed', 'abandoned'].includes(d.status))
    return (
      <button className="try" onClick={() => act({ action: 'verify_payment', id: d.id })}>
        Verify payment · {money(Number(d.amount) + Number(d.fee))}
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
  if (hidden) return <ReviewAmounts />;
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
function Hooks({ data, act, env }: Panel) {
  const restricted = env === 'live' && (!data.gates.live || data.terms !== data.gates.terms);
  const [secret, show] = useState('');
  useEffect(() => {
    if (!secret) return;
    const clear = () => show('');
    const t = setTimeout(clear, 120000);
    window.addEventListener('pagehide', clear);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pagehide', clear);
    };
  }, [secret]);
  return (
    <>
      <h2>Event delivery</h2>
      <a className="try" href={testGuide}>
        Verify signatures and handle retries <ArrowRight />
      </a>
      <p>Events are recorded locally. A subscription sends only selected events to your HTTPS receiver.</p>
      {restricted ? null : data.gates.hooks ? (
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
      {!restricted && data.hook && (
        <button onClick={() => act({ action: 'hook', url: '' })}>Remove endpoint</button>
      )}
      {!restricted && (
        <button className="try" onClick={() => act({ action: 'sample' })}>
          Create test event
        </button>
      )}
      <details>
        <summary>Delivery states and retries</summary>
        <p>
          Local events stay in Console. Retry and simulated states demonstrate a timeout without calling a
          receiver. Queued events target your subscribed endpoint. HTTP 2xx marks delivery. Other responses
          retry up to five attempts in total, starting after 30 seconds. Deduplicate by event ID, including
          after replay.
        </p>
      </details>
      <Records rows={data.events} title="Webhook events" exportable={false}>
        {(e) => (
          <>
            {e.attempt_history?.length > 0 && (
              <details>
                <summary>Attempt history</summary>
                {e.attempt_history.map((a: Row, i: number) => (
                  <div className="line" key={i}>
                    <span>
                      Attempt {a.attempt} · {a.result}
                    </span>
                    <small>{time(a.at)}</small>
                  </div>
                ))}
              </details>
            )}
            <button onClick={() => download('event-' + e.id, e.payload)}>
              <Download /> Save payload
            </button>
            {!restricted && (e.state === 'failed' || e.state === 'delivered') ? (
              <button className="action" onClick={() => act({ action: 'replay', id: e.id })}>
                Replay
              </button>
            ) : null}
          </>
        )}
      </Records>
    </>
  );
}
function Readiness({ data }: { data: Row }) {
  const f = data.flags,
    s = data.supplier;
  const groups: [string, [string, boolean, string][]][] = [
    [
      'Developer access',
      [
        ['New registrations', f.registration, 'Resume activation when support is available.'],
        ['Production access', f.live, 'Approve commercial terms and enable live access.'],
        ['Live key issuance', f.keys, 'Requires live access and separate issuance permission.'],
      ],
    ],
    [
      'Funding',
      [
        ['Manual deposits', f.manual, 'Approve the receiving account, then configure it in Live controls.'],
        ['Paystack prefunding', f.paystack, 'Confirm merchant eligibility and configure the live channel.'],
        ['Mobile Money fee', f.fee, 'Leave off until the proposed 2% fee is approved.'],
      ],
    ],
    [
      'Supplier readiness',
      [
        ['TELCOGH credentials configured', s.credential, 'Configure provider credentials in secure storage.'],
        ['Qualified package', s.mapping, 'Verify a mapping, current cost and delivery evidence.'],
        [
          'Supplier balance protection',
          s.sharedFunding,
          'Enable shared exposure checks and verify current supplier funds.',
        ],
      ],
    ],
    [
      'Purchasing',
      [
        [
          'Live order permission',
          f.orders,
          'Keep closed until provider qualification and settlement tests pass.',
        ],
        ['Supplier prerequisites', s.ready, 'Review the missing supplier checks and resale approval.'],
      ],
    ],
    [
      'API infrastructure',
      [
        ['Test API', f.testApi, 'Resume after maintenance.'],
        [
          'Outbound delivery',
          f.hooks,
          'Configure endpoint signing and enable delivery. Events stay available locally.',
        ],
      ],
    ],
    [
      'Notifications',
      [
        [
          'Phone verification configured',
          data.otp,
          'Check Arkesel OTP settings, sender and Main Balance. Manual support remains available.',
        ],
      ],
    ],
    [
      'Commercial approvals',
      [['Resale permission recorded', s.resale, 'Obtain written provider authorization before live sales.']],
    ],
  ];
  return (
    <>
      <h2>Operational readiness</h2>
      <p>
        These service checks apply across environments. Enabled settings still require valid terms, local
        controls and provider availability.
      </p>
      <div className="readiness">
        {groups.map(([title, rows]) => (
          <section key={title}>
            <h3>{title}</h3>
            {rows.map(([name, yes, next]) => (
              <div key={name}>
                <div className="line">
                  <span>{name}</span>
                  <b className={yes ? 'good' : ''}>
                    {yes
                      ? 'Enabled'
                      : name.includes('permission') || title === 'Funding'
                        ? 'Pending approval'
                        : 'Disabled'}
                  </b>
                </div>
                {!yes && <small>{next}</small>}
              </div>
            ))}
          </section>
        ))}
      </div>
      {data.failures.length > 0 && (
        <>
          <h3>Recent verification issues</h3>
          {data.failures.map((f: Row, i: number) => (
            <p key={i}>
              {label(f.failure)} · {time(f.created_at)}
            </p>
          ))}
        </>
      )}
    </>
  );
}
function Controls({ data, env, act }: Panel) {
  const cfg = data.config;
  const controls = [
    ['purchases', 'Package purchases', 'Pause new orders while preserving existing records.'],
    ['verified', 'Verified recipients', 'Allow eligible destinations.'],
    ['verification', 'Verification service', 'Allow checks for delayed recipients.'],
    ['delayed', 'Delayed purchases', 'Permit supported delayed orders.'],
    ['confirmation', 'Explicit consent', 'Require confirmation under the default policy.'],
    ['automatic', 'Automatic delay', 'Allow developers to opt into longer waits.'],
    ['manual', 'Manual funding', 'Issue transfer instructions when an approved receiver is available.'],
    ['paystack', 'Automated funding', 'Allow eligible card and Mobile Money deposits.'],
    ['fee', 'Mobile Money fee', 'Apply the optional 2% fee to eligible deposits only.'],
  ];
  const [draft, update] = useState<Row>({}),
    [version] = useState(cfg.revision);
  const values = { ...cfg, ...draft };
  const change = (k: string, v: any) => update({ ...draft, [k]: v });
  const monetary = [
    ['price', 'Developer rate'],
    ['margin', 'Minimum gross margin'],
    ...(env === 'test' ? [['opening', 'Opening test balance']] : [['cost', 'Acquisition cost']]),
  ];
  const cost = values.cost;
  const invalid =
    monetary.some(([k]) => Object.hasOwn(draft, k) && !draft[k]) ||
    !values.limit ||
    values.limit > 100 ||
    !Number.isInteger(values.limit);
  const margin = cost && values.price ? values.price - cost : null;
  return (
    <form
      key={version}
      onSubmit={(e) => {
        const b = fields(e);
        const { edited, ...changes } = draft;
        const input: Row = { ...changes, revision: version, action: 'controls', note: b.note };
        if (b.number) input.receiver = { number: b.number, name: b.name };
        if (b.owner) input.override = { owner: b.owner, price: pesewas(b.override) };
        act(input);
      }}
    >
      <div className="rail">
        <h2>{env === 'test' ? 'Demo North' : 'MTN standard'} · 1 GB</h2>
        <small>
          Revision {version} · {time(cfg.updated_at)}
        </small>
      </div>
      <div className="labGrid">
        <section>
          <h3>Pricing · GHS</h3>
          {monetary.map(([k, title]) => (
            <label key={k}>
              {title}
              <input
                inputMode="decimal"
                name={k}
                required={k !== 'cost'}
                defaultValue={cfg[k] ? decimal(cfg[k]) : ''}
                onChange={(e) => change(k, pesewas(e.target.value))}
              />
            </label>
          ))}
          <label>
            Maximum outstanding delayed orders
            <input
              type="number"
              min={1}
              max={100}
              defaultValue={cfg.limit}
              onChange={(e) => change('limit', Number(e.target.value))}
            />
          </label>
          <div className="inspect">
            <h3>Price preview</h3>
            <p>
              {money(cfg.price)} → {money(values.price)}
            </p>
            <p>
              {margin === null
                ? 'No acquisition cost recorded. Live purchases require a verified cost.'
                : 'Gross contribution ' +
                  money(margin) +
                  ' · ' +
                  ((100 * margin) / values.price).toFixed(2) +
                  '% before processing and other costs.'}
            </p>
            <small>
              Required contribution {money(values.margin)} · Funding fees are separate from order costs.
            </small>
            {env === 'live' && (
              <small>
                {!data.supplier.ready
                  ? 'Awaiting supplier qualification and verified cost.'
                  : !data.flags.orders ||
                      !values.purchases ||
                      values.pausedNetworks?.includes('mtn') ||
                      values.pausedPackages?.includes('mtn-standard-1gb')
                    ? 'Purchasing restricted by service controls.'
                    : margin != null && margin >= values.margin
                      ? 'Margin check passed. Each order still requires fresh eligibility and capacity.'
                      : 'Pricing is not ready.'}
              </small>
            )}
            {margin !== null && margin < values.margin && (
              <p className="warning">Below the margin floor. Live sales at this rate will be unavailable.</p>
            )}
          </div>
          <details>
            <summary>Individual rate</summary>
            <label>
              Developer account ID
              <input name="owner" onChange={() => change('edited', true)} />
            </label>
            <label>
              Rate in GHS
              <input name="override" inputMode="decimal" onChange={() => change('edited', true)} />
            </label>
          </details>
          {env === 'live' && data.flags.manual && (
            <details>
              <summary>Approved receiving account</summary>
              <label>
                Number
                <input
                  name="number"
                  defaultValue={cfg.receiver?.number}
                  onChange={() => change('edited', true)}
                />
              </label>
              <label>
                Registered name
                <input
                  name="name"
                  defaultValue={cfg.receiver?.name}
                  onChange={() => change('edited', true)}
                />
              </label>
            </details>
          )}
        </section>
        <section className="switches">
          <h3>Service controls</h3>
          {controls.map(([k, title, help]) => (
            <label key={k}>
              <input
                type="checkbox"
                name={k}
                checked={!!values[k]}
                onChange={(e) => change(k, e.target.checked)}
              />
              <span>
                {title}
                <small>{help}</small>
              </span>
            </label>
          ))}
        </section>
      </div>
      <label>
        Change note (optional)
        <input name="note" maxLength={160} />
      </label>
      <div className="rail">
        <small>
          {invalid
            ? 'Check the amounts and limits.'
            : Object.keys(draft).length
              ? 'Unsaved changes · Saving invalidates existing quotes.'
              : 'No unsaved changes'}
        </small>
        <button type="reset" onClick={() => update({})}>
          Cancel
        </button>
        <button disabled={invalid || !Object.keys(draft).length} className="action primary">
          Save {env} settings
        </button>
      </div>
    </form>
  );
}
function Review({ d, act }: { d: Row; act: Action }) {
  const [decision, choose] = useState('under_review');
  return (
    <form
      onSubmit={(e) => {
        const b = fields(e);
        act({
          action: 'review',
          owner: d.owner,
          id: d.id,
          decision,
          transaction: d.evidence,
          payer: d.payer,
          amount: d.amount,
          matched: b.matched === 'on',
          reason:
            b.reason ||
            (decision === 'rejected'
              ? 'Transfer could not be verified. Contact support with the receipt.'
              : 'Transfer awaiting reconciliation.'),
        });
      }}
    >
      <p>
        Check the receiving statement for {d.instructions.name} · {d.instructions.number}. Match{' '}
        {money(d.amount)} from {d.payer}, the receipt time and transfer ID.
      </p>
      <CopyField value={d.evidence} />
      <label>
        Decision
        <select value={decision} onChange={(e) => choose(e.target.value)}>
          <option value="under_review">Hold for review</option>
          <option value="rejected">Reject</option>
          <option value="approve">Approve credit</option>
        </select>
      </label>
      {decision === 'approve' ? (
        <label>
          <input type="checkbox" name="matched" required /> I independently verified the amount, transfer,
          sender and owner
        </label>
      ) : (
        <label>
          Message to developer (optional)
          <input name="reason" maxLength={160} />
        </label>
      )}
      <button className="action primary">
        {decision === 'approve' ? 'Credit ' + money(d.amount) : 'Save decision'}
      </button>
    </form>
  );
}
function Operations({
  data,
  env,
  act,
  api,
  section,
  password,
  set,
}: Panel & { api: Call; password: () => string; section: string; set: (s: string) => void }) {
  const m = data.metrics;
  return (
    <>
      <div className="tabs">
        {[
          'Overview',
          'Commercial',
          'Investigation',
          'Finance',
          'Accounts',
          'API orders',
          'API recipients',
          'Deposits',
          'Ledger',
          'Pricing & controls',
          'Webhooks',
          'Readiness',
        ].map((s) => (
          <button key={s} aria-pressed={section === s} onClick={() => set(s)}>
            {s}
          </button>
        ))}
      </div>
      {section === 'Commercial' && <Commercial api={api} env={env} password={password} />}
      {section === 'Investigation' && <Investigation api={api} env={env} password={password} />}
      {section === 'Finance' && <Finance api={api} env={env} password={password} />}
      {section === 'API recipients' && <Directory key={env} env={env} api={api} />}
      {section === 'Overview' && (
        <>
          <div className="walletLine">
            <Metric title="Available credit" value={money(m.available)} />
            <Metric title="Reserved" value={money(m.reserved)} />
            <Metric title="Deposits credited" value={money(m.credited)} />
            <Metric title="Captured" value={money(m.captured)} />
            <Metric title="Refunded" value={money(m.refunds)} />
          </div>
          <p>Deposits are purchasing funds. Captures include any amounts later refunded.</p>
          <div className="numbers">
            {[
              ['Developer profiles', m.registered],
              ['Activated', m.activated],
              ['Active keys · accounts, 30 days', m.integrations],
              ['API orders', m.orders],
              ['Delayed', m.delayed],
              ['Failed or refunded', m.failed],
              ['Supplier cost', money(m.supplier_cost)],
              ['Gross contribution', money(m.gross)],
            ].map(([k, v]) => (
              <Metric key={k} title={k} value={v} />
            ))}
          </div>
          <section className="systems">
            <h2>Operations queue</h2>
            {[
              ['Deposits', m.reviews + ' awaiting review · ' + m.pending + ' pending'],
              ['Investigation', m.investigation + ' orders under review'],
              ['Finance', 'Match payments and review corrections'],
              ['Commercial', 'Review access and exposure limits'],
              ['Webhooks', m.failed_hooks + ' failed deliveries'],
              ['API recipients', 'Directory and analytics'],
              ['Readiness', 'Check commercial access'],
            ].map(([k, v]) => (
              <button key={k} className="line" onClick={() => set(k)}>
                {k}
                <span>
                  {v} <ArrowUpRight />
                </span>
              </button>
            ))}
          </section>
        </>
      )}
      {section === 'Readiness' && <Readiness data={data} />}
      {section === 'Pricing & controls' && (
        <Controls key={data.config.revision} data={data} env={env} act={act} />
      )}
      {section === 'Deposits' && (
        <Records title="Deposit queue" rows={data.deposits} exportable={false}>
          {(d) => ['submitted', 'under_review'].includes(d.status) && <Review d={d} act={act} />}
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
            <>
              {' '}
              <CopyField value={u.owner} />
              <form
                onSubmit={(e) => {
                  const v = fields(e);
                  if (v.limit && !pesewas(v.limit))
                    return alert('Enter a positive amount with up to two decimal places.');
                  act({ action: 'limit', owner: u.owner, amount: v.limit ? pesewas(v.limit) : null });
                }}
              >
                <label>
                  Rolling 24-hour cap in GHS · Leave blank to remove
                  <input
                    name="limit"
                    defaultValue={u.spend_limit ? decimal(u.spend_limit) : ''}
                    inputMode="decimal"
                  />
                </label>
                <button className="action">Set limit</button>
              </form>
            </>
          )}
        </Records>
      )}
    </>
  );
}
export function Workspace({
  initialOrder,
  tab,
  env,
  api,
  children,
}: {
  initialOrder?: string;
  tab: string;
  env: string;
  api: Call;
  children?: ReactNode;
}) {
  const [days, setDays] = useState(7),
    [section, selectSection] = useState('Overview'),
    [from, setFrom] = useState(''),
    [to, setTo] = useState('');

  const admin = tab === 'admin';
  const [data, save] = useState<Row>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [page, jump] = useState(1),
    [message, tell] = useState('');
  const [privateAmounts, mask] = useState(readPrivacy);
  const hidden = !admin && privateAmounts;
  const hide = (next: boolean) => {
    mask(next);
    try {
      sessionStorage.setItem('mh.hideAmounts', next ? 'yes' : 'no');
    } catch {}
  };
  const [outcome, chooseOutcome] = useState('');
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
        if (body.action !== 'play')
          tell(
            body.action === 'transfer'
              ? 'Transfer submitted for independent review.'
              : 'Updated successfully.',
          );
      }
      try {
        save(
          await api(route, {
            env,
            action: 'summary',
            view: tab,
            outcome,
            section: admin ? section : undefined,
            days,
            page,
            from: from || undefined,
            to: to ? new Date(Date.parse(to) + 86400000).toISOString() : undefined,
          }),
        );
      } catch (err) {
        fail(
          (body.action === 'summary' ? '' : 'Request completed. Refresh to update the figures. ') +
            (err as Error).message,
        );
      }
    } catch (err) {
      const e = err as Error & { status?: number; requestId?: string; code?: string };
      if (body.action === 'play')
        after?.({
          http: e.status,
          requestId: e.requestId,
          success: false,
          environment: env,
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
  }, [page, days, from, to, section, outcome]);
  const more = data?.cursor?.more && page < 10000;
  const panel = { data: data!, act, env };
  return (
    <AmountPrivacy.Provider value={{ hidden, hide }}>
      <div className="commerce">
        <div className="rail">
          {env === 'test' ? (
            <span className="good">Sandbox</span>
          ) : (
            <b>Live · {label(data?.access?.state || data?.flags?.mode || 'Checking access')}</b>
          )}
          {!admin && !['overview', 'balance', 'ledger'].includes(tab) && (
            <button className="privacySwitch" onClick={() => hide(!hidden)}>
              {hidden ? <EyeOff /> : <Eye />}
              {hidden ? 'Show amounts' : 'Hide amounts'}
            </button>
          )}
          <button onClick={() => act({ action: 'summary' })} disabled={busy}>
            <RefreshCw />
            {busy ? 'Updating…' : 'Refresh'}
          </button>
        </div>
        {env === 'live' && (admin || data?.gates.live) && (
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
        {!data && busy && <p role="status">Loading {admin ? section.toLowerCase() : 'your workspace'}…</p>}
        {data && (
          <fieldset disabled={busy}>
            {admin ? (
              <Operations
                {...panel}
                api={api}
                section={section}
                password={() => {
                  const value = password.current?.value || '';
                  if (password.current) password.current.value = '';
                  return value;
                }}
                set={(s) => {
                  if (s === section) return;
                  jump(1);
                  selectSection(s);
                }}
              />
            ) : (
              <>
                {['webhooks', 'orders', 'ledger'].includes(tab) && (
                  <div className="range">
                    {tab === 'orders' && (
                      <label>
                        Order status
                        <select
                          value={outcome}
                          onChange={(e) => {
                            jump(1);
                            chooseOutcome(e.target.value);
                          }}
                        >
                          <option value="">All statuses</option>
                          {[
                            'confirmation_required',
                            'queued',
                            'verification_pending',
                            'processing',
                            'delivered',
                            'under_review',
                            'failed',
                            'cancelled',
                            'refunded',
                          ].map((x) => (
                            <option value={x} key={x}>
                              {label(x)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      From
                      <input
                        type="date"
                        value={from}
                        max={to}
                        onChange={(e) => {
                          jump(1);
                          setFrom(e.target.value);
                        }}
                      />
                    </label>
                    <label>
                      Through
                      <input
                        type="date"
                        min={from}
                        value={to}
                        onChange={(e) => {
                          jump(1);
                          setTo(e.target.value);
                        }}
                      />
                    </label>
                  </div>
                )}
                {data.financial_hold && (
                  <p className="warning">
                    New purchasing is on hold. Review your funding history and contact support about the
                    disputed payment.
                  </p>
                )}
                {env === 'live' &&
                  (tab === 'overview' || !data.gates.live || data.terms !== data.gates.terms) && (
                    <section className="liveSteps">
                      <h2>Live access</h2>
                      <p>
                        {{
                          unavailable:
                            'Mystery Hub has not opened commercial access. You can finish integration in Test without changing your account.',
                          pending:
                            'Commercial access is by invitation. Complete Test integration and await pilot approval.',
                          terms_required:
                            'Your account is eligible. Read and accept the current commercial terms before continuing.',
                          suspended:
                            'Commercial access is suspended. Existing orders and statements are still available.',
                          revoked: 'Commercial access was revoked. Contact support to review your account.',
                          pilot_approved:
                            'You have pilot access. Check the permissions below before funding your account or placing an order.',
                          commercial_active:
                            'Your commercial account is active. Confirm package availability and pricing before every purchase.',
                          restricted: 'Some actions are restricted. Check funding and purchase access below.',
                        }[String(data.access?.state) as 'unavailable'] ||
                          'Check current permissions and package availability before purchasing.'}
                      </p>
                      {data.access && (
                        <div className="availability">
                          {[
                            ['Terms', data.access.termsAccepted],
                            ['API keys', data.access.keys],
                            [
                              'Funding',
                              data.access.funding && (data.funding.paystack || data.funding.manual),
                            ],
                            [
                              'Purchases',
                              data.access.purchases && data.packages.some((p: Row) => p.available),
                            ],
                          ].map(([name, enabled]) => (
                            <span key={name}>
                              {name}
                              <b className={enabled ? 'good' : ''}>
                                {enabled ? (name === 'Terms' ? 'Accepted' : 'Available') : 'Pending'}
                              </b>
                            </span>
                          ))}
                        </div>
                      )}
                      {data.access?.limits && Object.values(data.access.limits).some(Boolean) && (
                        <details>
                          <summary>Account limits</summary>
                          {[
                            ['order', 'Single order'],
                            ['daily', 'Rolling 24 hours'],
                            ['reserved', 'Reservations'],
                            ['balance', 'Balance'],
                            ['pending', 'Open orders'],
                            ['delayed', 'Delayed orders'],
                            ['rate', 'Requests per minute'],
                          ].map(([key, title], i) =>
                            data.access.limits[key] ? (
                              <div className="line" key={key}>
                                <span>{title}</span>
                                <b>
                                  {i < 4
                                    ? hidden
                                      ? '••••••'
                                      : money(data.access.limits[key])
                                    : data.access.limits[key]}
                                </b>
                              </div>
                            ) : null,
                          )}
                        </details>
                      )}
                      <a className="try" href={testGuide}>
                        Integration and readiness guide <ArrowRight />
                      </a>
                      {data.gates.live && data.terms !== data.gates.terms && (
                        <>
                          <a className="try" href={data.gates.termsUrl}>
                            Read commercial terms
                          </a>
                          <button
                            onClick={() =>
                              act({ action: 'terms', version: data.gates.terms, accepted: true })
                            }
                          >
                            Accept {data.gates.terms}
                          </button>
                        </>
                      )}
                    </section>
                  )}

                {tab === 'overview' &&
                  (env === 'test' ||
                    data.access?.eligible ||
                    +data.balance.available_minor > 0 ||
                    +data.balance.reserved_minor > 0 ||
                    data.health.ordered) && <Overview {...panel} setDays={setDays} />}
                {['balance', 'ledger'].includes(tab) && (
                  <Funding
                    key={String(data.funding.manual) + data.funding.paystack}
                    {...panel}
                    ledger={tab === 'ledger'}
                  />
                )}
                {tab === 'orders' && <Orders {...panel} api={api} initialOrder={initialOrder} />}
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
                    <div className="policies">
                      {['verified_only', 'confirm_unverified', 'accept_delayed'].map((policy) => (
                        <button
                          key={policy}
                          disabled={env === 'live' && (!data.gates.live || data.terms !== data.gates.terms)}
                          aria-pressed={policy === data.policy}
                          onClick={() => {
                            if (policy !== 'accept_delayed' || confirm('Allow automatic delayed purchases?'))
                              act({ action: 'policy', policy });
                          }}
                        >
                          <b>{label(policy)}</b>
                          <small>
                            {policy === 'verified_only'
                              ? 'Decline any number that needs verification.'
                              : policy === 'confirm_unverified'
                                ? 'Recommended · Ask before placing a delayed order. No charge without confirmation.'
                                : 'Accept a possible multi-day wait without a second confirmation.'}
                          </small>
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
            {(page > 1 || more) &&
              (admin
                ? ['Accounts', 'API orders', 'Ledger', 'Deposits', 'Webhooks'].includes(section)
                : ['orders', 'ledger', 'webhooks', 'balance'].includes(tab)) && (
                <div className="rail">
                  <button disabled={page === 1} onClick={() => jump(page - 1)}>
                    ← Previous
                  </button>
                  Page {page}
                  <button disabled={!more} onClick={() => jump(page + 1)}>
                    Next →
                  </button>
                </div>
              )}
          </fieldset>
        )}
        {children}
      </div>
    </AmountPrivacy.Provider>
  );
}

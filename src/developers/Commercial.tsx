import { useEffect, useState, useRef, type FormEvent } from 'react';
import { ArrowUpRight, ChevronLeft, ShieldCheck, Search, Pause, Copy } from 'lucide-react';
import { money, pesewas, decimal } from '../../shared/developerMoney';
import './commercial.css';

type Row = Record<string, any>;
type Props = { api: (route: string, b: any) => Promise<Row>; env: string; password: () => string };
const fields = [
  ['order', 'Per purchase', true],
  ['daily', 'Rolling 24 hours', true],
  ['reserved', 'Outstanding reservations', true],
  ['balance', 'Purchasing balance', true],
  ['pending', 'Open orders', false],
  ['delayed', 'Delayed orders', false],
  ['rate', 'API requests per minute', false],
] as const;
const statuses: Record<string, string> = {
  standard: 'Follow rollout policy',
  approved: 'Pilot approved',
  suspended: 'Suspended',
  revoked: 'Revoked',
};
const when = (v: string) =>
  v
    ? new Date(v).toLocaleString('en-GB', {
        timeZone: 'Africa/Accra',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Never';
const diff = (before: Row, after: Row) => {
  const items = [];
  if (before.membership !== after.membership)
    items.push(statuses[before.membership] + ' → ' + statuses[after.membership]);
  for (const [key, label] of [
    ['purchasesPaused', 'Orders'],
    ['fundingPaused', 'Funding'],
  ]) {
    if (before[key] !== after[key]) items.push(label + (after[key] ? ' paused' : ' resumed'));
  }
  if (String(before.blocked) !== String(after.blocked))
    items.push(after.blocked.length ? 'MTN 1 GB blocked' : 'MTN 1 GB restriction removed');
  for (const [key, title, currency] of fields) {
    const shown = (v: number) => (v == null ? 'Default' : currency ? money(v) : String(v));
    if (before.limits[key] !== after.limits[key])
      items.push(title + ' · ' + shown(before.limits[key]) + ' → ' + shown(after.limits[key]));
  }
  return items;
};
export function Commercial({ api, env, password }: Props) {
  const [data, set] = useState<Row>(),
    [person, view] = useState<Row>(),
    [error, fail] = useState(''),
    [pending, busy] = useState(false),
    [query, search] = useState(''),
    [page, turn] = useState(1),
    [notice, notify] = useState('');
  const flight = useRef(0);
  async function run(payload: Row, apply: (d: Row) => void) {
    const n = ++flight.current;
    busy(true);
    fail('');
    notify('');
    try {
      const result = await api('admin/developers/operations', { ...payload, env });
      if (n === flight.current) apply(result);
    } catch (e) {
      if (n === flight.current) fail((e as Error).message);
    } finally {
      if (n === flight.current) busy(false);
    }
  }
  function load(current = 1) {
    view(undefined);
    turn(current);
    run({ action: 'commercialList', query, page: current }, set);
  }
  useEffect(() => {
    load();
    return () => {
      flight.current++;
    };
  }, [env]);
  const open = (owner: string) => run({ action: 'commercialDetail', owner }, view);
  const live = env === 'live';
  const pause = (network: boolean) => {
    const names = network ? data!.networks : data!.packages;
    run(
      {
        action: 'controls',
        revision: data!.revision,
        password: password(),
        [network ? 'pausedNetworks' : 'pausedPackages']: names.length
          ? []
          : [network ? 'mtn' : 'mtn-standard-1gb'],
      },
      () => load(page),
    );
  };
  return (
    <fieldset className="commercial" disabled={pending} aria-busy={pending}>
      {pending && <small role="status">Updating access…</small>}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="good">
          {notice}
        </p>
      )}
      {person ? (
        <>
          <button className="try" onClick={() => load(page)}>
            <ChevronLeft /> All developers
          </button>
          <Management
            key={person.owner + ':' + person.revision}
            person={person}
            live={live}
            save={(control) =>
              run(
                {
                  action: 'commercialSave',
                  owner: person.owner,
                  revision: person.revision,
                  control,
                  password: password(),
                },
                (d) => {
                  view(d);
                  notify('Account controls saved and recorded.');
                },
              )
            }
          />
        </>
      ) : (
        data && (
          <>
            <div className="rollout">
              <ShieldCheck />
              <div>
                <h2>
                  {!live
                    ? 'Test access'
                    : !data.live
                      ? 'Commercial access closed'
                      : data.mode === 'pilot'
                        ? 'Restricted pilot'
                        : 'General availability'}
                </h2>
                <p>
                  {live
                    ? 'Account approvals take effect only when the platform and applicable services are enabled.'
                    : 'Test controls apply to virtual funds. Switch to Live to manage commercial access.'}
                </p>
              </div>
            </div>
            {live && (
              <details>
                <summary>
                  Service restrictions · Dispatch {data.dispatch ? 'subject to supplier checks' : 'paused'}
                </summary>
                <p>
                  Block new purchases and unsent orders. Existing submissions remain under reconciliation.
                  Removing a restriction preserves all other gates.
                </p>
                <div className="rail">
                  {[true, false].map((network) => (
                    <button className="try" key={String(network)} onClick={() => pause(network)}>
                      <Pause />
                      {(network ? data.networks : data.packages).length ? 'Remove pause on' : 'Pause'}{' '}
                      {network ? 'MTN network' : 'MTN standard 1 GB'}
                    </button>
                  ))}
                </div>
              </details>
            )}
            {!!+data.quarantined && (
              <p role="alert" className="warning">
                {data.quarantined} conflicting historical receipts. Keep these claims on hold and reconcile
                both sources independently.
              </p>
            )}
            {data.attention.length > 0 && (
              <details>
                <summary>Payment and webhook attention · {data.attention.length} recent items</summary>
                {data.attention.map((a: Row) => (
                  <button key={a.id} className="attention" onClick={() => open(a.owner)}>
                    <span>
                      {a.kind}
                      <small>
                        {a.id} · {when(a.created_at)}
                      </small>
                    </span>
                    <span>
                      {a.kind === 'Disputed credit'
                        ? 'Urgent · Reconcile'
                        : a.kind === 'Webhook failed'
                          ? 'Check receiver'
                          : 'Match statement'}{' '}
                      <ArrowUpRight />
                    </span>
                  </button>
                ))}
              </details>
            )}
            <form
              className="rail"
              onSubmit={(e) => {
                e.preventDefault();
                load();
              }}
            >
              <input
                aria-label="Find developer"
                placeholder="Name or account ID"
                value={query}
                onChange={(e) => search(e.target.value)}
                maxLength={80}
              />
              <button className="try">
                <Search /> Find
              </button>
            </form>
            {!data.items.length && <p>No developer matches this search.</p>}
            {data.items.map((a: Row) => (
              <button className="person" key={a.owner} onClick={() => open(a.owner)}>
                <b>
                  {a.name}
                  <small>{a.owner}</small>
                </b>
                <span>
                  {a.suspended
                    ? 'Profile suspended'
                    : !a.verified_at
                      ? 'Awaiting verification'
                      : live
                        ? statuses[a.membership || 'standard']
                        : 'Test'}
                  <small>
                    {[a.purchases_paused ? 'Orders paused' : '', a.funding_paused ? 'Funding paused' : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
                <span>
                  {money(a.reserved ?? 0)}
                  <small>Reserved</small>
                </span>
                <ArrowUpRight />
              </button>
            ))}
            {(page > 1 || data.more) && (
              <div className="rail">
                <button disabled={page === 1} onClick={() => load(page - 1)}>
                  Previous
                </button>
                {page}
                <button disabled={!data.more} onClick={() => load(page + 1)}>
                  Next
                </button>
              </div>
            )}
          </>
        )
      )}
    </fieldset>
  );
}
function Management({ person: d, save, live }: { person: Row; save: (v: Row) => void; live: boolean }) {
  const [draft, edit] = useState(d.control),
    [invalid, mark] = useState<string[]>([]),
    [copied, copy] = useState(false);
  function amount(k: string, v: string, currency: boolean) {
    const n = v ? (currency ? pesewas(v) : Number(v)) : undefined;
    const bad =
      !!v &&
      (!n || !Number.isInteger(n) || n < 1 || n > (currency ? 100000000 : k === 'pending' ? 10000 : 100));
    mark([...invalid.filter((x) => x !== k), ...(bad ? [k] : [])]);
    edit({ ...draft, limits: { ...draft.limits, [k]: n } });
  }
  const changes = diff(d.control, draft);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (changes.length && !invalid.length) save(draft);
  }
  return (
    <>
      <div className="rail">
        <h2>{d.name}</h2>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(d.owner);
              copy(true);
            } catch {
              copy(false);
            }
          }}
        >
          {copied ? 'Copied' : d.owner} <Copy />
        </button>
      </div>
      <p>
        {d.active ? 'Test active' : 'Activation incomplete or suspended'} · Verified {when(d.verified)} ·
        Terms {d.testTerms || 'pending'}
        {live ? ' · Commercial terms ' + (d.terms || 'pending') : ''}
      </p>
      <div className="numbers">
        {[
          ['Available', money(d.available)],
          ['Reserved', money(d.reserved)],
          ['Open', d.stats.pending],
          ['Delivered', d.stats.delivered],
          ['Delayed', d.stats.delayed],
          ['1 GB rate', money(d.price)],
          ['Active keys', d.keys.active],
          ['Last key use', when(d.keys.last_used)],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      {d.access.financialHold && (
        <p className="warning">A financial hold is active. Inspect the original payment in Finance.</p>
      )}
      <form onSubmit={submit}>
        <div className="labGrid">
          <section className="switches">
            <h3>Account access</h3>
            {live && (
              <>
                <label>
                  Commercial policy
                  <select
                    value={draft.membership}
                    onChange={(e) => edit({ ...draft, membership: e.target.value })}
                  >
                    {Object.entries(statuses).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  Standard accounts are excluded from a pilot. General availability admits eligible standard
                  accounts. Suspension and revocation block access in either mode.
                </small>
              </>
            )}
            {(['purchasesPaused', 'fundingPaused'] as const).map((k, i) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={draft[k]}
                  onChange={(e) => edit({ ...draft, [k]: e.target.checked })}
                />
                {i ? 'Pause new funding' : 'Pause new purchases'}
              </label>
            ))}
            {live && (
              <label>
                <input
                  type="checkbox"
                  checked={!!draft.blocked.length}
                  onChange={(e) => edit({ ...draft, blocked: e.target.checked ? ['mtn-standard-1gb'] : [] })}
                />
                Block MTN standard 1 GB
              </label>
            )}
            <small>
              Existing balances and submitted orders are preserved. Removing pilot approval, suspension and
              revocation invalidate Live keys and remove the Live subscription.
            </small>
            <h3>Recent funding</h3>
            {!d.recent.length && <p>No deposits in this environment.</p>}
            {d.recent.map((r: Row) => (
              <div className="line" key={r.id}>
                {money(r.amount)} · {r.status}
                <small>
                  {when(r.created_at)} · {r.id}
                </small>
              </div>
            ))}
          </section>
          <section>
            <h3>Exposure limits</h3>
            <small>Blank fields use platform rules. The default API limit is 30 per minute.</small>
            {fields.map(([k, title, currency]) => (
              <label key={k}>
                {title}
                {currency ? ' (GHS)' : ''}
                <input
                  inputMode={currency ? 'decimal' : 'numeric'}
                  aria-invalid={invalid.includes(k)}
                  defaultValue={
                    d.control.limits[k] ? (currency ? decimal(d.control.limits[k]) : d.control.limits[k]) : ''
                  }
                  onChange={(e) => amount(k, e.target.value, currency)}
                />
              </label>
            ))}
          </section>
        </div>
        <div className="inspect">
          {invalid.length
            ? 'Check positive amounts and whole-number limits.'
            : changes.length
              ? changes.map((x) => <p key={x}>{x}</p>)
              : 'No pending changes'}
          <button className="action primary" disabled={!changes.length || !!invalid.length}>
            Save account controls
          </button>
        </div>
      </form>
      <h3>Recent access changes</h3>
      {d.history.map((h: Row) => (
        <details key={h.created_at}>
          <summary>
            {when(h.created_at)} · {h.actor}
          </summary>
          {diff(h.before_state, h.after_state).map((t) => (
            <p key={t}>{t}</p>
          ))}
        </details>
      ))}
      {!d.history.length && <small>No policy changes recorded.</small>}
    </>
  );
}

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Filter,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { SESSION_TOKEN_STORAGE_KEY } from '../utils/authStorage';
import './directory.css';

type Row = Record<string, any>;
type Props = {
  env: string;
  api: (route: string, body: unknown) => Promise<Row>;
  onOrder?: (id: string) => void;
};
const time = (value: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Accra',
  }).format(new Date(value));
const sum = (minor: string | number) => {
  const digits = String(minor).padStart(3, '0');
  return 'GH₵' + BigInt(digits.slice(0, -2)).toLocaleString('en-GB') + '.' + digits.slice(-2);
};
const label = (s: string) => s.replaceAll('_', ' ');
const observed = (s: string, at?: string) =>
  ((
    ({
      verified: 'Verified',
      unverified: 'Unverified',
      pending: 'Verification pending',
      unavailable: 'Verification unavailable',
      unknown: 'Verification unknown',
    }) as Record<string, string>
  )[s] || label(s)) + (at ? ' · ' + time(at) : '');

function CopyText({ text, title, visible = false }: { text: string; title: string; visible?: boolean }) {
  const [state, set] = useState('');
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set('Copied');
        } catch {
          set('Select text to copy');
        }
        setTimeout(() => set(''), 2100);
      }}
    >
      {state === 'Copied' ? <Check /> : <Copy />}
      <span role="status">{state || (visible ? title : '')}</span>
    </button>
  );
}
function Metric({ title, value }: { title: string; value: string | number }) {
  return (
    <div>
      <small>{title}</small>
      <strong>{value}</strong>
    </div>
  );
}
function Pager({
  count,
  size,
  page,
  go,
}: {
  count: number;
  size: number;
  page: number;
  go: (p: number) => void;
}) {
  return count > size || page > 1 ? (
    <div className="recipientTools">
      <button disabled={page === 1} onClick={() => go(page - 1)}>
        ← Previous
      </button>
      <span>
        Page {page} of {Math.max(1, Math.ceil(count / size))}
      </span>
      <button disabled={page * size >= count} onClick={() => go(page + 1)}>
        Next →
      </button>
    </div>
  ) : null;
}
function Analytics({ data }: { data: Row }) {
  const t = data.totals;
  const settled = t.delivered + t.failed;
  const days = Object.entries<number>(data.days ?? {}),
    max = Math.max(...days.map(([, n]) => n), 1);
  return (
    <>
      <div className="recipientMetrics">
        <Metric title="Unique recipients" value={t.recipients.toLocaleString()} />
        <Metric title="Delivered" value={t.delivered_gb.toLocaleString() + ' GB'} />
        <Metric
          title="Successful deliveries"
          value={settled ? ((100 * t.delivered) / settled).toFixed(1) + '%' : '—'}
        />
        <Metric title="Pending · incl. review" value={t.pending} />
        <Metric title="Net API charges" value={sum(t.captured_minor)} />
      </div>
      {!!t.recipients && (
        <details className="recipientAnalysis">
          <summary>Activity & distribution · {t.orders} orders</summary>
          <p>
            {t.uncertain} under review · {t.new_count} first seen in the last 30 days · {t.returning_count}{' '}
            repeat recipients · {(t.orders / t.recipients).toFixed(1)} orders per recipient · {t.delayed}{' '}
            delayed orders across {t.delayed_recipients} recipients
          </p>
          <p>
            {t.delivered} delivered · {t.failed} failed · {t.cancelled} cancelled. Success uses delivered and
            failed orders. API charges exclude refunds and represent developer purchases. Retail prices are
            unknown.
          </p>
          {!!t.unknown_volume && (
            <p>{t.unknown_volume} deliveries have unknown volume and are excluded from GB.</p>
          )}
          <div className="recipientAnalytics">
            <section>
              <h3>Orders by active day</h3>
              <small>Latest 14 active days · Ghana</small>
              <div
                className="recipientPlot"
                role="img"
                aria-label={days.map(([d, n]) => d + ' ' + n + ' orders').join(', ')}
              >
                {days.map(([day, n]) => (
                  <span
                    key={day}
                    title={day + ' · ' + n + ' orders'}
                    style={{ height: Math.max(3, (n * 100) / max) + '%' }}
                  />
                ))}
              </div>
              <div className="recipientAxis">
                <small>{days.at(0)?.[0]}</small>
                <small>{days.at(-1)?.[0]}</small>
              </div>
              <details>
                <summary>Daily counts</summary>
                {days.map(([d, n]) => (
                  <div key={d} className="recipientAxis">
                    <span>{d}</span>
                    <b>{n}</b>
                  </div>
                ))}
              </details>
            </section>
            {['networks', 'packages'].map((k) => (
              <section key={k}>
                <h3>{k === 'networks' ? 'Network orders' : 'Top packages'}</h3>
                {Object.entries<number>(data[k] ?? {}).map(([name, n]) => (
                  <div key={name} className="recipientAxis">
                    <span>{name}</span>
                    <b>{n}</b>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </details>
      )}
    </>
  );
}
function History({
  info,
  close,
  go,
  reveal,
  onOrder,
  busy,
  error,
}: {
  info: Row;
  close: () => void;
  go: (p: number) => void;
  reveal: boolean;
  busy: boolean;
  error: string;
  onOrder?: Props['onOrder'];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const phone = info.rows[0].recipient;
  return (
    <dialog ref={ref} onCancel={close} aria-labelledby="recipient-details-title" className="recipientDrawer">
      <header>
        <div>
          <small>Recipient details · All orders in this environment</small>
          <h2 id="recipient-details-title">{phone}</h2>
        </div>
        <button aria-label="Close recipient details" onClick={close}>
          <X />
        </button>
      </header>
      {reveal && <CopyText title="Copy number" text={phone} />}
      <p>
        {info.total} {Number(info.total) === 1 ? 'order' : 'orders'} · {info.delivered_gb} GB delivered ·{' '}
        {info.developers} developer {Number(info.developers) === 1 ? 'account' : 'accounts'}
      </p>
      {Number(info.unknown_volume) > 0 && <p>{info.unknown_volume} deliveries have unknown volume.</p>}
      <p>
        {info.pending} outstanding · {info.delayed_pending} awaiting delayed fulfillment
      </p>
      <p>
        First order {time(info.first_order)}
        <br />
        Last order {time(info.last_order)} · {observed(info.latest_observation, info.observed_at)}
      </p>
      <small>Verify again before purchase. Open an order to reconcile its charge and delivery.</small>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {info.rows.map((o: Row) => (
          <details key={o.id}>
            <summary>
              <span>
                Open API order · {o.network} · {o.package}
              </span>
              <strong>{label(o.status)}</strong>
              <small>
                {time(o.created_at)} · {o.developer}
              </small>
            </summary>
            <div className="recipientRef">
              <code>{o.id}</code>
              <CopyText text={o.id} title="Copy order ID" />
            </div>
            <p>
              {sum(o.amount)} · {label(o.financial)}
              <br />
              {observed(o.observation, o.eligibility_at)} · {label(o.policy)}
              {o.confirmed_at && (
                <>
                  <br />
                  Confirmed {time(o.confirmed_at)}
                </>
              )}
              <br />
              Updated {time(o.updated_at)}
            </p>
            <small>Developer ID {o.owner}</small>
            {!!o.events?.length && (
              <section>
                <h3>Delivery history</h3>
                {o.events.map((entry: Row, i: number) => (
                  <div className="recipientAxis" key={i}>
                    <span>{label(entry.event.replace(/^order[.]/, ''))}</span>
                    <time>{time(entry.created_at)}</time>
                  </div>
                ))}
              </section>
            )}
            {!!o.entries?.length && (
              <section>
                <h3>Charge history</h3>
                {o.entries.map((entry: Row, i: number) => (
                  <div className="recipientAxis" key={i}>
                    <span>
                      {label(entry.kind)} · {sum(entry.amount)}
                    </span>
                    <time>{time(entry.created_at)}</time>
                  </div>
                ))}
              </section>
            )}
            {onOrder && (
              <button
                onClick={() => {
                  close();
                  onOrder(o.id);
                }}
              >
                Open API order <ArrowUpRight />
              </button>
            )}
          </details>
        ))}
        <Pager count={Number(info.total)} page={info.page} size={info.rowLimit} go={go} />
      </fieldset>
    </dialog>
  );
}

export function Directory({ env, api, onOrder }: Props) {
  const [data, setData] = useState<Row>(),
    [info, details] = useState<Row>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [message, tell] = useState('');
  const [selected, select] = useState<string[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const sequence = useRef(0);
  const filter = data?.filter ?? {},
    show = !!data?.show;
  async function load(mode: string, patch: Row = {}) {
    const ticket = ++sequence.current;
    const query = patch.filter ?? filter;
    const page = patch.page ?? 1,
      reveal = patch.show ?? show;
    wait(true);
    fail('');
    tell('');
    try {
      const result = await api('admin/developers/operations', {
        ...query,
        action: 'directory',
        mode,
        env,
        page,
        reveal,
        reference: patch.reference,
      });
      if (ticket !== sequence.current) return;
      if (mode === 'list') {
        select([]);
        setData({ ...result, page, show: reveal, filter: query });
      } else if (mode === 'detail') details({ ...result, reference: patch.reference, page });
      else {
        const a = document.createElement('a');
        a.download =
          'api-recipients-' + env + '-' + mode + '-' + new Date().toISOString().slice(0, 10) + '.csv';
        a.href = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        tell('Prepared ' + result.count + ' matching recipients for download.');
      }
    } catch (e) {
      if (ticket !== sequence.current) return;
      const issue = e as Error & { status?: number };
      if (!issue.status || [401, 403].includes(issue.status)) {
        setData(undefined);
        details(undefined);
        select([]);
      }
      fail(issue.message);
    } finally {
      if (ticket === sequence.current) wait(false);
    }
  }
  useEffect(() => {
    load('list', { filter: {}, show: false });
    const conceal = () => {
      select([]);
      sequence.current++;
      form.current?.reset();
      details(undefined);
      wait(false);
      setData(undefined);
      tell('Directory hidden for privacy.');
      fail('');
    };
    const visibility = () => {
      if (document.hidden) conceal();
    };
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key === SESSION_TOKEN_STORAGE_KEY) conceal();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('storage', storage);
    window.addEventListener('pagehide', conceal);
    return () => {
      sequence.current++;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('storage', storage);
      window.removeEventListener('pagehide', conceal);
    };
  }, [env]);
  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q: Row = Object.fromEntries(new FormData(e.currentTarget));
    q.pending = q.pending === 'on';
    q.recent = q.recent === 'on';
    if (q.repeat === 'on') q.minimum = Math.max(2, Number(q.minimum || 1));
    load('list', { filter: q });
  }
  function toggle() {
    if (show) {
      setData(undefined);
      select([]);
      form.current?.reset();
      load('list', { show: false, filter: {}, page: 1 });
    } else load('list', { show: true, page: data?.page });
  }
  return (
    <section className="recipientDirectory">
      <div className="recipientHeading">
        <div>
          <h2>API recipients</h2>
          <p>
            {env === 'test'
              ? 'Sandbox records only. Resets archive previous activity.'
              : 'Live API purchases only.'}{' '}
            Checks and unconfirmed orders are excluded. Filters apply to matching orders. Open a number for
            its full history.
          </p>
        </div>
        {data?.permissions.reveal && (
          <button className="recipientToggle" onClick={toggle} aria-pressed={show}>
            {show ? <EyeOff /> : <Eye />}
            {show ? 'Hide numbers' : 'Show numbers'}
          </button>
        )}
      </div>
      {!info && error && <p role="alert">{error}</p>}
      {busy && <p role="status">Retrieving records…</p>}
      {message && <p role="status">{message}</p>}
      {!data && !busy && (
        <button onClick={() => load('list', { show: false, filter: {} })}>Refresh directory</button>
      )}
      {data && (
        <>
          <form ref={form} onSubmit={search} autoComplete="off">
            <div className="recipientTools">
              <label>
                <Search /> Recipient
                <input
                  name="search"
                  type="tel"
                  aria-label="Recipient search"
                  placeholder={data.permissions.reveal ? 'Phone or last 4 digits' : 'Last 4 digits'}
                  maxLength={40}
                />
              </label>
              <button type="submit" disabled={busy}>
                Search
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  form.current?.reset();
                  load('list', { filter: {} });
                }}
              >
                Clear
              </button>
            </div>
            <details>
              <summary>
                <Filter /> Filters {Object.values(filter).some(Boolean) ? '· Applied' : ''}
              </summary>
              <div className="recipientFilters">
                <label>
                  Network
                  <select name="network">
                    <option value="">All networks</option>
                    {Object.keys(data.networks || {})
                      .filter((n) => n !== 'unknown')
                      .map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    <option value="unknown">Unknown</option>
                  </select>
                </label>
                <label>
                  Source developer
                  <input name="source" placeholder="Name or account ID" maxLength={80} />
                </label>
                <label>
                  From
                  <input name="from" type="date" />
                </label>
                <label>
                  Through
                  <input name="to" type="date" />
                </label>
                <label>
                  Order status
                  <select name="status">
                    <option value="">All statuses</option>
                    {['delivered', 'pending', 'under_review', 'failed', 'cancelled'].map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Verification
                  <select name="verification">
                    <option value="">Any observation</option>
                    {[
                      'verified',
                      'unverified',
                      'pending',
                      'unknown',
                      'unavailable',
                      'suspended',
                      'ineligible',
                      'invalid',
                    ].map((o) => (
                      <option key={o} value={o}>
                        {observed(o)}
                      </option>
                    ))}
                    <option value="delayed">Any delayed purchase</option>
                  </select>
                </label>
                <label>
                  Minimum orders
                  <input name="minimum" type="number" min="1" placeholder="1" />
                </label>
              </div>
              <div className="recipientChecks">
                <label>
                  <input type="checkbox" name="repeat" />
                  Repeat recipients
                </label>
                <label>
                  <input type="checkbox" name="recent" />
                  Active in 30 days
                </label>
                <label>
                  <input type="checkbox" name="pending" />
                  Outstanding orders
                </label>
              </div>
              <button type="submit" disabled={busy}>
                Apply filters
              </button>
            </details>
          </form>
          <Analytics data={data} />
          <div className="recipientHeading">
            <h3>{data.totals.recipients} matching recipients</h3>
            {!!data.rows.length && (
              <div className="recipientTools">
                {show && data.permissions.export && selected.length > 0 && (
                  <CopyText
                    title={'Copy selected (' + selected.length + ')'}
                    text={selected.join('\n')}
                    visible
                  />
                )}
                <button disabled={busy} onClick={() => load('summary')}>
                  <Download />
                  Summary CSV
                </button>
                {data.permissions.export && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (
                        confirm(
                          'Download full numbers for all ' +
                            data.totals.recipients +
                            ' recipients matching the last applied filters? Protect this file and delete it after use.',
                        )
                      )
                        load('export');
                    }}
                  >
                    <Download />
                    Export numbers
                  </button>
                )}
              </div>
            )}
          </div>
          {!data.rows.length ? (
            <div className="recipientEmpty">
              <Users />
              <h3>No matching recipients</h3>
              <p>Records appear after an API order reserves funds. Try clearing your filters.</p>
            </div>
          ) : (
            <div className="recipientList">
              {data.rows.map((r: Row) => (
                <article key={r.latest_order}>
                  <div className="recipientRef">
                    {show && data.permissions.export && (
                      <label>
                        <input
                          aria-label={'Select ' + r.recipient}
                          type="checkbox"
                          checked={selected.includes(r.recipient)}
                          onChange={(e) =>
                            select(
                              e.target.checked
                                ? [...selected, r.recipient]
                                : selected.filter((n) => n !== r.recipient),
                            )
                          }
                        />
                      </label>
                    )}
                    <button
                      className="recipientPhone"
                      disabled={busy}
                      onClick={() => load('detail', { reference: r.latest_order })}
                    >
                      {r.recipient} <ArrowUpRight />
                    </button>
                    {show && <CopyText title="Copy number" text={r.recipient} />}
                  </div>
                  <small>
                    {r.networks} · {r.orders} {Number(r.orders) === 1 ? 'order' : 'orders'} · {r.delivered_gb}{' '}
                    GB delivered
                  </small>
                  <p>
                    <strong>{sum(r.captured_minor)}</strong> net API charges
                  </p>
                  <p>
                    {r.delivered} delivered · {r.pending} pending · {r.failed} failed · {r.cancelled}{' '}
                    cancelled
                  </p>
                  <p>
                    {r.latest_developer}
                    {r.developers > 1 ? ' + ' + (r.developers - 1) + ' more' : ''}
                  </p>
                  <small>
                    First {time(r.first_order)}
                    <br />
                    Last {time(r.last_order)} · {observed(r.latest_observation, r.observed_at)}
                  </small>
                  <small className={r.pending ? 'recipientWarning' : ''}>Outstanding · {r.outstanding}</small>
                </article>
              ))}
            </div>
          )}
          <Pager
            count={data.totals.recipients}
            page={data.page}
            size={data.rowLimit}
            go={(page) => load('list', { page })}
          />
          <p className="recipientNotice">
            <ShieldCheck />
            For support, delivery and reconciliation only. Access is logged. These numbers do not indicate SMS
            consent.
          </p>
        </>
      )}
      {info && (
        <History
          info={info}
          key={info.page}
          close={() => {
            sequence.current++;
            wait(false);
            details(undefined);
          }}
          reveal={show}
          go={(page) => load('detail', { reference: info.reference, page })}
          onOrder={onOrder}
          busy={busy}
          error={error}
        />
      )}
    </section>
  );
}

import { useState } from 'react';
import { Play, ArrowRight, Copy, Download, RefreshCw, Braces, Terminal } from 'lucide-react';
import { ops, endpoint, scenarios } from './contracts';
import { samples, download } from './snippets';
import { Code } from './Example';
import { useAmounts, ReviewAmounts } from './AmountPrivacy';
import type { Panel, Row } from './Workspace';
const paths = [
  'packages',
  'package',
  'recipients/check',
  'submit',
  'confirm',
  'lookup',
  'orders',
  'transactions',
  'events',
  'balance',
  'status',
  'networks',
  'account',
  'ping',
];
const outcomes = [
  ['Successful delivery', 'Accept the purchase and capture the virtual funds.'],
  ['Unverified recipient', 'Try the current policy for someone who needs verification.'],
  ['Delayed verification', 'Check status after confirmation to follow a reservation.'],
  ['Delivery failure', 'See a capture followed by one refund.'],
  ['Unknown outcome', 'Keep funds reserved while the order is under review.'],
  ['Verification suspended', 'Block purchases requiring delayed verification.'],
  ['Verification outage', 'See an unavailable response without a debit.'],
  ['Ineligible recipient', 'Reject an unsupported destination.'],
  ['Maintenance', 'Observe a temporary purchasing pause.'],
  ['Insufficient funds', 'Test a rejected order without changing your balance.'],
  ['Rate limit', 'Handle a 429 and wait before retrying.'],
  ['Webhook retry', 'Inspect a simulated delivery retry in Events.'],
];
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const languages = ['cURL', 'Node.js', 'Python', 'PHP', 'JSON'] as const;
export function Playground({ data, act }: Panel) {
  const { money, hidden } = useAmounts();
  const [idx, choose] = useState(3),
    [pkg, product] = useState('test_001'),
    [phone, setPhone] = useState('0241234567'),
    [scenario, setScenario] = useState('success'),
    [key, renew] = useState<string>(crypto.randomUUID()),
    [id, setId] = useState(data.orders[0]?.id || ''),
    [result, set] = useState<Row>(),
    [lang, language] = useState<(typeof languages)[number]>('cURL'),
    [pane, view] = useState('Request'),
    [page, turn] = useState('1'),
    [raw, edit] = useState<string | null>(null),
    [problem, warn] = useState('');
  const [path, description] = ops[idx],
    { method } = endpoint(idx),
    body = idx === 2 || idx === 3,
    lookup = [4, 5].includes(idx),
    list = [6, 7, 8].includes(idx);
  const selected = data.packages.find((p: Row) => p.id === pkg);
  const form = { recipient: phone, package_id: pkg, version: selected.version, scenario };
  const code = samples(
    idx,
    form,
    key,
    idx === 1 ? pkg : lookup ? id : undefined,
    list ? '?page=' + page : '',
  );
  function change(i: number) {
    choose(i);
    warn('');
    edit(null);
    view('Request');
    set(undefined);
  }
  function apply() {
    try {
      const v = JSON.parse(raw!);
      if (
        !v ||
        typeof v.recipient !== 'string' ||
        !/^\+?\d{1,15}$/.test(v.recipient) ||
        !data.packages.some((p: Row) => p.id === v.package_id && v.version === p.version) ||
        !scenarios.includes(v.scenario) ||
        Object.keys(v).some((k) => !Object.hasOwn(form, k))
      )
        throw Error();
      product(v.package_id);
      setPhone(v.recipient);
      setScenario(v.scenario);
      edit(null);
      warn('');
    } catch {
      warn(
        'Keep the current package version, a fictional number, and a supported scenario. Check JSON syntax.',
      );
    }
  }
  function run(i = idx, orderId = id) {
    const before = data.balance.available_minor,
      start = performance.now();
    if ([4, 5].includes(i) && !uuid.test(orderId)) return warn('Choose an existing order or paste its UUID.');
    if (i === 3 && !/^[a-zA-Z0-9._-]{8,96}$/.test(key))
      return warn('Use 8–96 letters, numbers, dots, underscores or hyphens for the key.');
    if (list && (!/^\d+$/.test(page) || +page < 1 || +page > 10000))
      return warn('Choose a page between 1 and 10,000.');
    warn('');
    const input = [2, 3].includes(i) ? form : list ? { page: +page } : {};
    act({ action: 'play', route: paths[i], input, key, id: i === 1 ? pkg : orderId }, (r) => {
      if (r.id && r.financial) setId(r.id);
      set({
        body: r,
        http: r.success ? 200 : r.http || 'Offline',
        before,
        duration: Math.round(performance.now() - start),
        i,
        input,
        key,
      });
      view('Response');
    });
  }
  const r = result?.body;
  return (
    <div className="studio">
      <div className="endpoint">
        <b data-verb={method}>{method}</b>
        <select aria-label="Endpoint" value={idx} onChange={(e) => change(+e.target.value)}>
          {ops.map(([p], i) => (
            <option value={i} key={i}>
              {endpoint(i).method} /{p}
            </option>
          ))}
        </select>
        <span>Test v1</span>
      </div>
      <div className="phoneTabs tabs">
        {['Request', 'Response'].map((t) => (
          <button key={t} aria-pressed={pane === t} onClick={() => view(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="editors" data-pane={pane}>
        <section>
          <div className="rail">
            <h2>Request</h2>
            {body && (
              <button
                onClick={() => {
                  edit(raw === null ? JSON.stringify(form, null, 2) : null);
                  warn('');
                }}
              >
                <Braces />
                {raw === null ? 'Edit JSON' : 'Discard edits'}
              </button>
            )}
          </div>
          <p>{description}</p>
          {raw !== null ? (
            <>
              <textarea
                aria-label="Request JSON"
                rows={9}
                value={raw}
                onChange={(e) => edit(e.target.value)}
              />
              <button className="try" onClick={apply}>
                Apply JSON
              </button>
            </>
          ) : (
            <>
              {(body || idx === 1) && (
                <label>
                  Package
                  <select value={pkg} onChange={(e) => product(e.target.value)}>
                    {data.packages.map((p: Row) => (
                      <option key={p.id} value={p.id}>
                        {p.network} · {p.allowance} · {money(p.amount_minor)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {body && (
                <>
                  <label>
                    Fictional recipient
                    <input
                      inputMode="tel"
                      maxLength={14}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/[^0-9+]/g, ''))}
                    />
                  </label>
                  <label>
                    Scenario
                    <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                      {scenarios.map((s, i) => (
                        <option value={s} key={s}>
                          {outcomes[i][0]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <small>{outcomes[scenarios.indexOf(scenario)][1]}</small>
                </>
              )}
              {idx === 3 && (
                <label>
                  Idempotency-Key
                  <input
                    value={key}
                    maxLength={96}
                    onChange={(e) => renew(e.target.value.replace(/[^a-zA-Z0-9._-]/g, ''))}
                  />
                  <button type="button" className="try" onClick={() => renew(crypto.randomUUID())}>
                    <RefreshCw />
                    New purchase key
                  </button>
                </label>
              )}
              {lookup && (
                <label>
                  Order ID
                  <input value={id} onChange={(e) => setId(e.target.value)} list="recent-ids" />
                  <datalist id="recent-ids">
                    {data.orders.map((o: Row) => (
                      <option value={o.id} key={o.id}>
                        {o.status}
                      </option>
                    ))}
                  </datalist>
                </label>
              )}
              {list && (
                <label>
                  Page
                  <input
                    type="number"
                    min="1"
                    max="10000"
                    value={page}
                    onChange={(e) => turn(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
          {problem && (
            <p role="alert" className="warning">
              {problem}
            </p>
          )}
          <button className="action primary" disabled={raw !== null} onClick={() => run()}>
            <Play />
            {idx === 4 ? 'Accept possible multi-day delay' : 'Run request'}
          </button>
          <small>Signed-in sandbox session · No live charges</small>
        </section>
        <section>
          <div className="rail">
            <h2>Response</h2>
            {r && (
              <button onClick={() => download('sandbox-response', r)}>
                <Download /> JSON
              </button>
            )}
          </div>
          {r ? (
            <div key={r.requestId} className="revealResult">
              <div className="line">
                <b className={result.http === 200 ? 'good' : 'warning'}>
                  {result.http} · {endpoint(result.i).method} /{ops[result.i][0]}
                </b>
                <small>{result.duration} ms</small>
              </div>
              <p>
                Available before {money(result.before)} → now {money(data.balance.available_minor)}
              </p>
              {r.error && <p className="warning">{r.error}</p>}
              {r.status === 'confirmation_required' && (
                <div className="consent">
                  <b>Unverified · No charge</b>
                  <p>
                    Delivery may take several days. Check the recipient and price below before confirming.
                  </p>
                  <p>
                    •••• {r.recipient_suffix} · {r.package_id} · {money(r.amount_minor)} · Expires{' '}
                    {new Date(r.confirmation_expires_at).toLocaleTimeString()}
                  </p>
                  {hidden && <ReviewAmounts />}
                  <button
                    disabled={hidden}
                    className="action primary"
                    onClick={() => {
                      choose(4);
                      run(4, r.id);
                    }}
                  >
                    Accept delayed delivery
                  </button>
                </div>
              )}
              {r.status === 'verification_pending' && (
                <p>Funds reserved. Check status after ten seconds for this simulation.</p>
              )}
              {r.status === 'under_review' && (
                <p>Outcome uncertain. Keep this reference and avoid another purchase.</p>
              )}
              <div className="rail">
                {r.eligibility_status && (
                  <button className="try" onClick={() => change(3)}>
                    Prepare order <ArrowRight />
                  </button>
                )}
                {r.id && r.financial && (
                  <button
                    className="try"
                    onClick={() => {
                      choose(5);
                      run(5, r.id);
                    }}
                  >
                    Check order status
                  </button>
                )}
                {result.i === 3 &&
                  key === result.key &&
                  JSON.stringify(form) === JSON.stringify(result.input) && (
                    <button onClick={() => run(3)}>Repeat request</button>
                  )}
                <button onClick={() => change(7)}>Ledger</button>
                <button onClick={() => change(8)}>Events</button>
              </div>
              {hidden ? (
                <ReviewAmounts />
              ) : (
                <Code label="Sandbox · JSON" value={JSON.stringify(r, null, 2)} />
              )}
            </div>
          ) : (
            <div className="await">
              <Terminal />
              <h3>Ready to run</h3>
              <p>Send your request to see the HTTP status, timing and virtual balance change here.</p>
            </div>
          )}
        </section>
      </div>
      <div className="rail">
        <h2>Server example</h2>
        <div className="tabs">
          {languages.map((l) => (
            <button key={l} aria-pressed={l === lang} onClick={() => language(l)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {lookup && !uuid.test(id) ? (
        <p>Enter a valid order ID first.</p>
      ) : (
        <Code label={method + ' /' + path} value={code[lang]} />
      )}
    </div>
  );
}

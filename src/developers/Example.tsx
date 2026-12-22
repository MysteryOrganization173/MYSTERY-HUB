import {
  RotateCcw,
  ArrowRight,
  Radio,
  Layers,
  Wallet,
  Webhook,
  ScanLine,
  History,
  Send,
  Activity,
} from 'lucide-react';
import {
  initial,
  simulate,
  example,
  scenarios,
  operations,
  networks,
  json,
  request,
  type Op,
  type Scenario,
  type Result,
} from './model';
import { testGuide, reference, sandbox } from './routes';

import { useState, useEffect } from 'react';
import { Check, Copy, Play } from 'lucide-react';

export function Code({ label, value }: { label: string; value: string }) {
  const [state, set] = useState('Copy');
  useEffect(() => set('Copy'), [value]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      set('Copied');
    } catch {
      set('Select text to copy');
    }
    setTimeout(() => set('Copy'), 2400);
  }
  return (
    <div className="sample">
      <div>
        {label}
        <button onClick={copy} aria-live="polite">
          {state === 'Copied' ? <Check /> : <Copy />}
          {state}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>
          {value.split(/("[^"]*"|GET|Host|Accept)/g).map((s, i, parts) =>
            i % 2 ? (
              <span key={i} style={{ color: parts[i + 1]?.startsWith(':') ? '#97caff' : '#60e6ac' }}>
                {s}
              </span>
            ) : (
              s
            ),
          )}
        </code>
      </pre>
    </div>
  );
}
const icons = [Radio, Layers, ScanLine, Wallet, Send, Activity, History, Webhook];
export function Picker({ network, set }: { network: string; set: (v: string) => void }) {
  return (
    <div className="networks">
      {networks.map((n, i) => (
        <button key={n} aria-pressed={network === n} onClick={() => set(n)}>
          <i style={{ background: ['#ffc628', '#669bff', '#ff5d68'][i] }} />
          {n}
        </button>
      ))}
    </div>
  );
}
export function Exchange({ result: r, show = true }: { result: Result; show?: boolean }) {
  const [lang, set] = useState('cURL');
  return (
    <div className="exchange">
      <div className="method">
        <b>{r.method}</b> {r.path}
      </div>
      {r.path.endsWith('/events') && !r.body ? (
        <p className="waiting">Create an order to preview the incoming event.</p>
      ) : (
        <>
          <div className="languages">
            {['cURL', 'JavaScript', 'Python'].map((l) => (
              <button aria-pressed={l === lang} key={l} onClick={() => set(l)}>
                {l}
              </button>
            ))}
          </div>
          <Code
            label={r.path.endsWith('/events') ? 'Inbound example' : 'Draft request'}
            value={request(r, lang)}
          />
        </>
      )}
      {show ? (
        <Code
          label={r.path.endsWith('/events') && r.body ? 'Event payload' : 'Simulated response · ' + r.code}
          value={json(r.data)}
        />
      ) : (
        <p className="waiting">Run the simulation to inspect the response.</p>
      )}
    </div>
  );
}
const fields: Record<Op, string[][]> = {
  networks: [['networks', 'string[]', 'Network labels for the selector']],
  packages: [
    ['network', 'string', 'Required query · network label'],
    ['packages', 'object[]', 'ID, allowance and fictional credit cost'],
  ],
  recipient: [
    ['network', 'string', 'Required · selected network'],
    ['recipient', 'string', 'Required · demo token'],
    ['eligible', 'boolean', 'Result for this network only'],
  ],
  balance: [['credits', 'integer', 'Available simulation units']],
  order: [
    ['key', 'string', 'Required · one key per purchase'],
    ['package_id', 'string', 'Required · catalogue ID'],
    ['recipient', 'string', 'Required · demo token'],
    ['order.id', 'string', 'Reference for status checks'],
  ],
  status: [
    ['id', 'string', 'Required path · order reference'],
    ['order.status', 'string', 'pending, unknown, failed or delivered'],
  ],
  history: [['orders', 'object[]', 'Snapshot of local orders, oldest first']],
  event: [
    ['event_id', 'string', 'Delivery deduplication key'],
    ['type', 'string', 'Event name'],
    ['order', 'object', 'Order snapshot at event time'],
  ],
};
function fromHash(): Op {
  return (
    operations.find(([key]) => '#' + key === location.hash)?.[0] ??
    (location.pathname.includes('/payments') ? 'balance' : 'packages')
  );
}

export function Lab({ interactive }: { interactive: boolean }) {
  const [op, select] = useState<Op>(location.hash ? fromHash() : interactive ? 'order' : fromHash());
  const [session, save] = useState(initial);
  const [scenario, choose] = useState<Scenario>('success');
  const [network, pick] = useState(networks[0]);
  const [result, display] = useState<Result>();
  const [selected, track] = useState('');
  const [runs, count] = useState(0);
  function change(next: Op) {
    track('');
    select(next);
    choose('success');
    display(undefined);
  }
  useEffect(() => {
    const sync = () => {
      if (location.hash && !operations.some(([key]) => location.hash === '#' + key)) return;
      change(location.hash ? fromHash() : interactive ? 'order' : 'packages');
      document.getElementById('builder')?.scrollIntoView({ block: 'start' });
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [interactive]);
  const preview = interactive ? simulate(session, op, scenario, network, selected) : example(op);
  const current = result ?? preview;
  const last = session.orders.at(-1);
  const inspected = session.orders.find((o) => o.id === selected) ?? last;
  const info = operations.find((v) => v[0] === op)!;
  const error =
    op === 'order'
      ? simulate(initial(), op, 'insufficient')
      : op === 'recipient'
        ? simulate(initial(), op, 'invalid')
        : op === 'status' || op === 'event'
          ? simulate(initial(), op)
          : undefined;
  return (
    <div className="wrap lab">
      <div className="labtitle">
        <div className="eyebrow">
          <Activity />
          {interactive ? 'Local simulation' : 'Illustrative contract'}
        </div>
        <h1>{interactive ? 'Sandbox' : 'API reference'}</h1>
        <p>
          {interactive
            ? 'Experiment with fictional credits and recipients. Nothing is sent or saved.'
            : 'Draft operations for learning only. The example.invalid host is reserved. Authentication and production schemas are still open.'}
        </p>
        <a className="try" href={testGuide}>
          Authenticated test API <ArrowRight />
        </a>
      </div>
      {interactive && (
        <div className="ledger">
          <div>
            Demo balance<strong>{session.balance} credits</strong>
          </div>
          <div>
            Orders<strong>{session.orders.length}</strong>
          </div>
          <div>
            Latest order<strong>{last?.status ?? 'None'}</strong>
          </div>
          <button
            onClick={() => {
              save(initial());
              change('order');
              pick(networks[0]);
              count(0);
              history.replaceState(null, '', sandbox);
            }}
          >
            <RotateCcw />
            Reset
          </button>
        </div>
      )}
      <div className="workbench">
        <nav aria-label="Operations">
          {operations.map(([key, title, method], i) => {
            const Icon = icons[i];
            return (
              <a
                href={'#' + key}
                key={key}
                aria-current={op === key ? 'page' : undefined}
                onClick={() => {
                  if (location.hash === '#' + key) change(key);
                }}
              >
                <Icon />
                {title}
                <small>{key === 'event' ? 'IN' : method}</small>
              </a>
            );
          })}
        </nav>
        <section id="builder">
          <div className="eyebrow">
            {interactive ? 'Request builder' : 'Operation ' + (operations.indexOf(info) + 1)}
          </div>
          <h2>{info[1]}</h2>
          <p>{info[4]}</p>
          {interactive ? (
            <>
              {['packages', 'recipient', 'order'].includes(op) && scenario !== 'duplicate' && (
                <>
                  <h3>Network</h3>
                  <Picker
                    network={network}
                    set={(v) => {
                      pick(v);
                      display(undefined);
                    }}
                  />
                </>
              )}
              {last && (op === 'status' || op === 'event') && (
                <label>
                  Order
                  <select
                    value={selected || last.id}
                    onChange={(e) => {
                      track(e.target.value);
                      display(undefined);
                    }}
                  >
                    {session.orders.map((o) => (
                      <option value={o.id} key={o.id}>
                        {o.id} · {o.status}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(op === 'order' || op === 'recipient') && (
                <label>
                  Scenario
                  <select
                    value={scenario}
                    onChange={(e) => {
                      choose(e.target.value as Scenario);
                      display(undefined);
                    }}
                  >
                    {(Object.keys(scenarios) as Scenario[])
                      .filter((k) => op === 'order' || ['invalid', 'success'].includes(k))
                      .map((k) => (
                        <option key={k} value={k}>
                          {op === 'recipient' && k === 'success' ? 'Eligible recipient' : scenarios[k]}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {op === 'order' && result?.code === 202 ? (
                <>
                  <button
                    className="action primary"
                    onClick={() => {
                      choose('duplicate');
                      display(undefined);
                    }}
                  >
                    Prepare same request
                  </button>
                  <button className="try" onClick={() => display(undefined)}>
                    Prepare new order <ArrowRight />
                  </button>
                </>
              ) : (
                <button
                  className="action primary"
                  onClick={() => {
                    save(preview.next);
                    display(preview);
                    count(runs + 1);
                  }}
                >
                  <Play />
                  Run simulation
                </button>
              )}
              <div role="status" className="outcome">
                {result ? (
                  <>
                    <strong>
                      Run {runs} · {result.code}
                    </strong>
                    <p>
                      {result.code >= 400
                        ? (result.data as { message: string }).message
                        : op === 'order'
                          ? scenario === 'duplicate'
                            ? 'Original order returned. No new deduction.'
                            : 'Check status before retrying. A submission alone does not confirm delivery.'
                          : op === 'status' && inspected?.status === 'failed'
                            ? 'The demo returned the credits once.'
                            : op === 'status' && inspected?.status === 'unknown'
                              ? 'Reconcile this reference before retrying.'
                              : 'Inspect the simulated result in the response panel.'}
                    </p>
                  </>
                ) : (
                  <p>Use only the built-in examples. Reloading clears this session.</p>
                )}
              </div>
              {last && (
                <div className="links">
                  {(['status', 'event', 'history', 'order'] as Op[])
                    .filter((k) => k !== op)
                    .map((k) => (
                      <a key={k} href={'#' + k}>
                        {operations.find((x) => x[0] === k)![1]} <ArrowRight />
                      </a>
                    ))}
                </div>
              )}
            </>
          ) : (
            <>
              <h3>Fields</h3>
              {fields[op].map(([name, type, desc]) => (
                <div className="field" key={name}>
                  <code>{name}</code> <small>{type}</small>
                  <p>{desc}</p>
                </div>
              ))}
              {error && (
                <details>
                  <summary>Example error · {error.code}</summary>
                  <Code label="Simulated error" value={json(error.data)} />
                </details>
              )}
              <a className="action primary" href={sandbox + '#' + op}>
                Try in sandbox <ArrowRight />
              </a>
            </>
          )}
          <a className="try" href={interactive ? reference + '#' + op : '/developers/docs/conventions'}>
            {interactive ? 'Read reference' : 'Request conventions'} <ArrowRight />
          </a>
        </section>
        <Exchange result={current} show={!interactive || !!result} />
      </div>
    </div>
  );
}

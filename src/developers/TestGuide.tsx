import { samples } from './snippets';
import { integrationArchive } from './archive';
import { useState, useEffect } from 'react';
import { Download } from 'lucide-react';
import { Code } from './Example';
import { guide, workspace, testGuide } from './routes';
import { ops, downloads, endpoint, root, live, errors, scenarios } from './contracts';
import node from './kit/start.mjs?raw';
import php from './kit/start.php?raw';
import python from './kit/start.py?raw';
import verify from './kit/verify.mjs?raw';
import verifyPy from './kit/verify.py?raw';
import readme from './kit/README.md?raw';

const library: Record<string, unknown> = {
  ...downloads(),
  'curl-examples.txt': ops.map(([path], i) => '# ' + path + '\n' + samples(i).cURL).join('\n\n'),
  'checklist.md': [
    'Verify your registered phone and accept test terms',
    'Store a Test key server-side and call ping',
    'Fetch packages and latest price version',
    'Check the recipient and handle unavailable verification',
    'Confirm delays only after informed consent',
    'Save a unique key per purchase and reuse on identical retries',
    'Match order status with ledger and signed events',
    'Test holds, refunds, retries and key rotation',
    'Confirm commercial approval, terms version and separate Live credentials',
    'Check spending, pending, delayed, rate and balance limits',
    'Verify the approved receiving account and reconcile one deposit before purchasing',
    'Require enabled product, verification and delivery routes before checkout',
    'Test signed replay, duplicate prevention, long delays and linked corrections',
  ]
    .map((x) => '- [ ] ' + x)
    .join('\n'),
  'README.md': readme,
  'start.mjs': node,
  'start.py': python,
  'start.php': php,
  'verify.mjs': verify,
  'verify.py': verifyPy,
  '.env.example': 'MH_TEST_KEY=\nMH_INTENT=demo-purchase-001\n',
};
function save(name: string) {
  const value = library[name],
    a = document.createElement('a');
  a.href = URL.createObjectURL(
    name.endsWith('.zip')
      ? integrationArchive(library)
      : new Blob([typeof value === 'string' ? value : JSON.stringify(value, null, 2)], {
          type: 'application/octet-stream',
        }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
export function ErrorGuide() {
  const lookup = () => errors.find((r) => r[1] === location.hash.slice(1))?.[1] || '';
  const [q, set] = useState(lookup);
  useEffect(() => {
    const update = () => set(lookup());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const filtered = errors.filter((row) => row.join(' ').toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="test-guide">
      <h2>Find an API error</h2>
      <input
        placeholder="Search by code, HTTP status or symptom"
        aria-label="Find an API error"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      <p>
        Rejected requests make no new debit. An earlier order may still hold funds. Check its status and
        statement before changing the purchase key. Retry only transient failures, with the original key and
        body.
      </p>
      {!filtered.length && <p>No matching errors.</p>}
      {filtered.map(([http, code, recovery]) => (
        <details key={code} id={code} open={q === code}>
          <summary>
            {http} · {code}
          </summary>
          <p>{recovery}</p>
          <Code
            label="Error shape"
            value={JSON.stringify(
              { success: false, environment: 'test', requestId: '<uuid>', code, error: '<message>' },
              null,
              2,
            )}
          />
        </details>
      ))}
      <a className="try" href={workspace + '#playground'}>
        Reproduce in Playground →
      </a>
    </section>
  );
}
export function TestGuide({ compact = false }: { compact?: boolean }) {
  const fromHash = () => {
    const key = location.hash.slice(1);
    return (
      (
        {
          networks: 11,
          packages: 0,
          recipient: 2,
          balance: 9,
          order: 3,
          status: 5,
          history: 6,
          event: 8,
        } as Record<string, number>
      )[key] ?? (ops[Number(key)] ? Number(key) : 0)
    );
  };
  const [i, choose] = useState(fromHash),
    [lang, set] = useState('cURL');
  useEffect(() => {
    const update = () => {
      choose(fromHash());
      set('cURL');
      if (location.hash !== '#downloads') document.getElementById('operation')?.scrollIntoView();
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const { method, body, url, description, response } = endpoint(i);
  const examples: Record<string, string> = samples(i, body);
  useEffect(() => {
    if (location.hash === '#downloads') document.getElementById('downloads')?.scrollIntoView();
  }, []);
  return (
    <div className="test-guide">
      {!compact && (
        <>
          <h2>First purchase</h2>
          <p>
            Read packages and balance. Check a synthetic phone, then submit an order using the current package
            version. Save the returned ID for status checks. In events, match the reference to the order ID
            and reconcile the matching transactions against your new balance.
          </p>
          <Code label="Test base URL" value={root} />
          <Code label="Live · disabled" value={live} />
          <p>
            Use a server-side Bearer key from the matching environment. The same paths are reserved for Live.
            Real purchases, funding and live keys are closed. All examples use Test. The default limit is 30
            requests per minute across keys in the same account and environment. On 429, follow Retry-After or
            wait at least a minute.
          </p>
        </>
      )}
      <div className={compact ? '' : 'apiGrid'}>
        {!compact && (
          <nav aria-label="API operations">
            {ops.map(([path], n) => (
              <a key={n} href={'#' + n} aria-current={n === i ? 'page' : undefined}>
                <b data-method={endpoint(n).method}>{endpoint(n).method}</b>/{path}
              </a>
            ))}
          </nav>
        )}
        <div id="operation">
          <label>
            Operation
            <select
              value={i}
              onChange={(e) => {
                location.hash = e.target.value;
                choose(+e.target.value);
                set('cURL');
              }}
            >
              {ops.map(([path], j) => (
                <option value={j} key={j}>
                  {endpoint(j).method} /{path}
                </option>
              ))}
            </select>
          </label>
          <p>{description}</p>
          <Code label={method + ' · Test URL'} value={url} />
          {[4, 5].includes(i) && (
            <p>Replace the example UUID with your own order ID. No request body is needed.</p>
          )}
          {[6, 7, 8].includes(i) && (
            <p>
              Optional filters include page (integer starting at 1, 50 per page), from (inclusive ISO
              timestamp) and to (exclusive ISO timestamp).
            </p>
          )}
          {body && (
            <p>
              Send recipient and package_id as strings. Orders also require an integer version and a unique
              Idempotency-Key header of 8–96 letters, digits, dots, underscores or hyphens. Retry with
              identical inputs. Optional policy accepts verified_only, confirm_unverified or accept_delayed
              within your account limits.
            </p>
          )}
          <div className="languages">
            {Object.keys(examples).map((k) => (
              <button key={k} aria-pressed={lang === k} onClick={() => set(k)}>
                {k}
              </button>
            ))}
          </div>
          <Code label={method + ' /' + ops[i][0] + ' · ' + lang} value={examples[lang]} />
          <Code label="200 · Example response" value={JSON.stringify(response, null, 2)} />
        </div>
      </div>
      <a className="try" href={workspace + '#playground'}>
        Open playground →
      </a>
      {compact ? (
        <a className="try" href={testGuide}>
          See downloads →
        </a>
      ) : (
        <>
          <h2>Test delivery outcomes</h2>
          <p>
            Set the optional scenario string on a test check or order. Use a fresh purchase key for each new
            case. Omit scenario on Live.
          </p>
          <Code label="Test scenarios" value={scenarios.join('\n')} />
          <p>
            With the default policy, unverified and delayed orders await explicit confirmation. Allow several
            days in your own consent flow. Test delivery settles on a read after ten seconds. A failed
            delivery generates order.failed and order.refunded. A timeout leaves funds reserved for review.
            Inspect order.delivered in events on success.
          </p>
          <a className="try" href={guide + '/errors'}>
            Search errors and recovery →
          </a>
          <h2>From Test to commercial access</h2>
          <p>
            The public simulator runs examples without a key. Test uses authenticated requests and virtual
            funds. Live requires separate credentials, current terms and an eligible account. Pilot access is
            by approval. Funding and orders have separate controls. No live delivery route is qualified yet.
          </p>
          <p>
            To reject unverified numbers use <code>verified_only</code>. With <code>confirm_unverified</code>,
            show the price and possible multi-day wait before confirming the original order within five
            minutes. Nothing is held while consent is pending. Use <code>accept_delayed</code> only with prior
            consent and a supported route. Stop when verification is unavailable.
          </p>
          <p>
            After a lost response, resend the same body and purchase key. Check the returned ID against
            orders, transactions and signed events. A reservation can remain under review for days. Keep the
            original reference and contact support before making another purchase.
          </p>
          <h2 id="downloads">Integration kit</h2>
          <button className="action primary" onClick={() => save('mystery-hub-test-kit.zip')}>
            <Download /> Download complete kit
          </button>
          <p>
            Start with the README. Inject the test key and a unique purchase reference through your server
            environment. Run one example per intent.
          </p>
          <Code label="Choose one" value={'node start.mjs\npython3 start.py\nphp start.php'} />
          <div className="kit">
            {Object.keys(library).map((name) => (
              <button key={name} onClick={() => save(name)}>
                <Download size={16} />
                {name}
              </button>
            ))}
          </div>
          <h2>Verify incoming events</h2>
          <p>
            When delivery is enabled, verify the timestamp and raw bytes, check the environment and persist
            each event ID once. Acknowledge with 2xx after storing the event.
          </p>
          <Code label="Node.js · Signature" value={verify} />
          <a className="try" href={workspace + '#keys'}>
            Create a test key →
          </a>
        </>
      )}
    </div>
  );
}

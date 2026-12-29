import { useEffect, useRef, useState } from 'react';
import { money } from '../../shared/developerMoney';

type Row = Record<string, any>;
type Props = { api: (path: string, b: any) => Promise<any>; env: string; password: () => string };
const time = (v: string | null) =>
  v
    ? new Date(v).toLocaleString('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Africa/Accra',
      })
    : '—';
const labels: Record<string, string> = {
  escalate: 'Escalate for investigation',
  resume: 'Resume monitoring',
  attach: 'Attach recovered reference',
  delivered: 'Record verified delivery',
  failed: 'Record confirmed failure',
  cancel_unsent: 'Cancel before submission',
};
function Resolution({ o, sandbox, save }: { o: Row; sandbox: boolean; save: (b: Row) => void }) {
  const [decision, choose] = useState('escalate');
  const proof = ['attach', 'delivered', 'failed'].includes(decision);
  const submitted = o.attempted_at || (sandbox && o.status === 'under_review');
  const choices = [
    'escalate',
    ...(!submitted
      ? sandbox
        ? []
        : ['cancel_unsent']
      : [
          ...(o.supplier_ref ? (sandbox ? [] : ['resume']) : sandbox ? [] : ['attach']),
          'delivered',
          'failed',
        ]),
  ];
  return (
    <form
      key={o.id}
      onSubmit={(e) => {
        e.preventDefault();
        const fields = Object.fromEntries(new FormData(e.currentTarget));
        save({
          id: o.id,
          owner: o.owner,
          reference: o.supplier_ref,
          decision,
          ...fields,
          matched: fields.matched === 'on',
          confirmed: fields.confirmed === 'on',
        });
      }}
    >
      <label>
        Case action
        <select value={decision} onChange={(e) => choose(e.target.value)}>
          {choices.map((k) => (
            <option key={k} value={k}>
              {labels[k]}
            </option>
          ))}
        </select>
      </label>
      {proof && (
        <>
          {!sandbox && !o.supplier_ref && decision !== 'failed' && (
            <label>
              Recovered TELCOGH reference
              <input required name="reference" maxLength={100} />
            </label>
          )}
          <label>
            Independent evidence
            <select name="source" required defaultValue="">
              <option disabled value="">
                Choose a source
              </option>
              <option value="provider_statement">Supplier statement</option>
              <option value="provider_support">Supplier support confirmation</option>
            </select>
          </label>
          <label>
            Unique evidence record ID
            <input name="evidence" required maxLength={100} pattern="[a-zA-Z0-9_\-]+" />
          </label>
          <p>
            {decision === 'attach'
              ? 'Resume status checks without a new purchase.'
              : decision === 'delivered'
                ? 'Capture ' + money(o.amount) + ' from the reservation.'
                : 'Return ' + money(o.amount) + ' to available credit. A timeout is insufficient evidence.'}
          </p>
          <label>
            <input type="checkbox" name="matched" required /> I verified this outcome against the recipient,
            bundle, cost, reference and submission time.
          </label>
        </>
      )}
      {decision === 'cancel_unsent' && (
        <label>
          <input type="checkbox" name="confirmed" required /> Release the unsubmitted reservation of{' '}
          {money(o.amount)}
        </label>
      )}
      {decision === 'escalate' && (
        <p>Keep funds reserved. Existing status checks continue where supported.</p>
      )}
      <label>
        Note (optional)
        <input name="note" maxLength={160} placeholder="Omit phone numbers and credentials" />
      </label>
      <button className="action primary">{labels[decision]}</button>
    </form>
  );
}
export function Investigation({ api, env, password }: Props) {
  const [query, search] = useState(''),
    [data, set] = useState<Row>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [result, tell] = useState(''),
    seq = useRef(0);
  async function load(page = 1, change?: Row, id = query) {
    const order = ++seq.current;
    wait(true);
    fail('');
    tell('');
    try {
      if (change) {
        const saved = await api('admin/developers/operations', {
          env,
          ...change,
          action: 'investigate',
          password: password(),
        });
        if (order === seq.current) tell('Case saved · ' + saved.status.replaceAll('_', ' '));
      }
      const next = await api('admin/developers/operations', { env, action: 'investigations', page, id });
      if (order === seq.current) set(next);
    } catch (e) {
      if (order === seq.current) fail((e as Error).message);
    } finally {
      if (order === seq.current) wait(false);
    }
  }
  useEffect(() => {
    set(undefined);
    search('');
    load(1, undefined, '');
    return () => {
      seq.current++;
    };
  }, [env]);
  const wallet = data?.capacity;
  return (
    <fieldset disabled={busy} aria-busy={busy}>
      <div className="rail">
        <h2>Supplier investigations</h2>
        <button onClick={() => load()}>Refresh queue</button>
      </div>
      {env === 'test' ? (
        <p>Simulated cases only. No supplier contact or real settlement.</p>
      ) : (
        wallet && (
          <section className="inspect">
            <h3>TELCOGH · {wallet.state.replaceAll('_', ' ')}</h3>
            <p>
              Last observation {time(wallet.observedAt)} GMT · {money(wallet.observed)}
            </p>
            <div className="numbers">
              {[
                ['Retail commitments', 'retail'],
                ['Opening exposure', 'opening'],
                ['Awaiting dispatch', 'reserved'],
                ['Submitted exposure', 'pending'],
                ['Recent settlements', 'recent'],
                ['Minimum reserve', 'floor'],
                ['Estimated capacity', 'capacity'],
              ].map(([title, k]) => (
                <div key={k}>
                  <small>{title}</small>
                  <strong>{money(wallet[k])}</strong>
                </div>
              ))}
            </div>
            <p>
              {wallet.state === 'current'
                ? 'Estimate only. Each reservation rechecks the shared wallet and package cost.'
                : 'Check supplier qualification, reserve and wallet freshness before purchasing. Do not repeat an uncertain purchase.'}
            </p>
          </section>
        )
      )}
      <form
        className="rail"
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <label>
          Order reference
          <input value={query} onChange={(e) => search(e.target.value)} placeholder="Exact order ID" />
        </label>
        <button className="try">Find order</button>
        <button
          onClick={() => {
            search('');
            load(1, undefined, '');
          }}
          type="button"
        >
          All outstanding
        </button>
      </form>
      {busy && <p role="status">Checking cases…</p>}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {result && <p role="status">{result}</p>}
      {data && !data.cases.length && !error && (
        <p>{query ? 'No order matched this reference.' : 'No outstanding reservations.'}</p>
      )}
      <div className="records">
        {data?.cases.map((o: Row) => (
          <details key={o.id + o.status + (o.supplier_ref || '')}>
            <summary>
              <span>
                {o.package} · •••• {o.suffix}
                <small>{time(o.created_at)}</small>
              </span>
              <span className="ref">{o.id}</span>
              <span className="outcome">
                {o.financial === 'reserved' &&
                (o.missing || o.escalated_at || o.prolonged || o.status === 'under_review')
                  ? 'Priority · '
                  : ''}
                {o.status.replaceAll('_', ' ')}
              </span>
              <strong>{money(o.amount)}</strong>
            </summary>
            <div className="inspect">
              <p>
                {o.financial !== 'reserved'
                  ? 'Settled. Review the journal for accounting history.'
                  : o.missing
                    ? 'No supplier reference. Match the supplier record before resolving or attaching a reference. Never resubmit.'
                    : o.supplier_ref
                      ? 'Check the status history before intervening. Monitoring continues while this order is open.'
                      : o.delayed
                        ? 'Verification can take several days.'
                        : 'Check the dispatch and evidence history.'}
              </p>
              <dl>
                {[
                  ['Developer', o.owner],
                  ['Mapping', o.product_snapshot?.mapping_version],
                  ['Escalated GMT', time(o.escalated_at)],
                  ['Verification', o.eligibility_state || 'Unknown'],
                  ['Cost', money(o.cost)],
                  ['Price revision', o.version],
                  ['Attempted GMT', time(o.attempted_at)],
                  ['Supplier reference', o.supplier_ref],
                  ['Last observation', o.supplier_last_result?.replaceAll('_', ' ')],
                  ['Checks', o.checks],
                  ['Last check GMT', time(o.supplier_checked_at)],
                  ['Next check GMT', time(o.next_check)],
                ].map(([name, v]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{v ?? '—'}</dd>
                  </div>
                ))}
              </dl>
              {o.actions?.map((r: Row, i: number) => (
                <p key={i}>
                  {time(r.created_at)} · {labels[r.decision]}
                </p>
              ))}
              {o.financial === 'reserved' &&
                (o.busy ? (
                  <p>Check in progress. Refresh when the worker finishes.</p>
                ) : (
                  <Resolution o={o} sandbox={env === 'test'} save={(b) => load(data!.page, b)} />
                ))}
            </div>
          </details>
        ))}
      </div>
      {data && (data.more || data.page > 1) && (
        <div className="rail">
          <button disabled={data.page === 1} onClick={() => load(data.page - 1)}>
            Previous
          </button>
          {data.page}
          <button disabled={!data.more} onClick={() => load(data.page + 1)}>
            Next
          </button>
        </div>
      )}
    </fieldset>
  );
}

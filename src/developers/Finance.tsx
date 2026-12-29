import { useEffect, useState } from 'react';
import { ShieldCheck, Search, ReceiptText } from 'lucide-react';
import { money } from '../../shared/developerMoney';
type Row = Record<string, any>;
type Props = { env: string; api: (route: string, b: unknown) => Promise<Row>; password: () => string };
const decisions: Record<string, [string, string]> = {
  dispute: ['Dispute funding', 'Pause new purchases and funding. Existing orders can still settle.'],
  reverse: [
    'Reverse disputed principal',
    'Deduct only the original credit from unreserved developer funds. The processing fee stays separate.',
  ],
  recover: [
    'Restore reversed credit',
    'Use only after independent proof of recovery. This restores the reversed principal.',
  ],
  clear: ['Clear funding dispute', 'Use after proof that the original payment stands. No credit is added.'],
  refund: [
    'Refund captured order',
    'Return the captured amount as developer purchasing credit. No cash is sent.',
  ],
  late_delivery: [
    'Record late delivery',
    'Record supplier evidence after release or refund. The developer is not charged again.',
  ],
};
const display = (date: string) => new Date(date).toLocaleString('en-GB', { timeZone: 'Africa/Accra' });
const label = (v: string) => v.replaceAll('_', ' ');
export function Finance({ env, api, password }: Props) {
  const [query, search] = useState(''),
    [matches, list] = useState<Row[]>([]),
    [owner, choose] = useState<Row>(),
    [info, set] = useState<Row>(),
    [ref, reference] = useState(''),
    [item, select] = useState<Row>(),
    [mode, decision] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [message, tell] = useState('');
  const route = 'admin/developers/operations';
  async function run(action: () => Promise<void>) {
    if (busy) return;
    wait(true);
    fail('');
    tell('');
    try {
      await action();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const load = () =>
    run(async () => {
      const result = await api(route, { action: 'commercialList', env, query });
      choose(undefined);
      set(undefined);
      select(undefined);
      reference('');
      list(result.items.filter((a: Row) => a.membership != null));
      if (!result.items.some((a: Row) => a.membership != null))
        tell('No open purchasing account in this selection. Search by exact account ID.');
    });
  useEffect(() => {
    void load();
  }, [env]);
  function inspect(row: Row, id = '') {
    return run(async () => {
      select(undefined);
      decision('');
      reference(id);
      const result = await api(route, { action: 'finance', env, owner: row.owner, mode: 'inspect', id });
      set(result);
      choose(row);
      select(result.item);
      if (result.item) decision(result.item.actions[0] || '');
      else if (id) tell('No matching order or deposit in the current account period.');
    });
  }
  const audit = info?.audit;
  return (
    <section>
      <h2>Financial review</h2>
      <p>
        Check the journal against current obligations. Corrections require independent evidence and apply to
        the original transaction only.
      </p>
      <fieldset disabled={busy}>
        <form
          className="rail"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <label className="lookup">
            <Search />
            <input
              aria-label="Search purchasing accounts"
              placeholder="Developer name or ID"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <button className="action">Find account</button>
        </form>
        {matches.length > 0 && (
          <label>
            Purchasing account
            <select
              value={owner?.owner || ''}
              onChange={(e) => {
                const row = matches.find((x) => x.owner === e.target.value);
                if (row) void inspect(row);
              }}
            >
              <option value="" disabled>
                Choose an account
              </option>
              {matches.map((x) => (
                <option key={x.owner} value={x.owner}>
                  {x.name} · {x.owner}
                </option>
              ))}
            </select>
          </label>
        )}
        {owner && audit && (
          <>
            <div className="rail">
              <h3>
                {owner.name} · {env}
              </h3>
              <button className="try" onClick={() => inspect(owner)}>
                Refresh
              </button>
            </div>
            <small>{owner.owner}</small>
            <div className="walletLine">
              {[
                ['Available', audit.available],
                ['Reserved', audit.reserved],
                ['Reversed', audit.reversed],
                ['Reinstated', audit.recovered],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <strong>{money(v)}</strong>
                </div>
              ))}
            </div>
            <p className={audit.consistent ? 'good' : 'warning'}>
              {audit.consistent ? (
                <>
                  <ShieldCheck /> Journal reconciled · {audit.entries} entries
                </>
              ) : (
                'Mismatch detected. Pause new purchases and compare original evidence before proceeding.'
              )}
            </p>
            {info?.hold && (
              <p className="warning">Dispute hold · New purchases and funding are restricted.</p>
            )}
            {!!info?.quarantine?.length && (
              <details>
                <summary>Historical receipt exceptions · {env} across all accounts</summary>
                <p>
                  The latest 50 ambiguous claims are blocked from reuse. Inspect original records before
                  taking any action.
                </p>
                {info.quarantine.map((r: Row) => (
                  <div className="line" key={r.reference}>
                    {r.source} · {display(r.created_at)}
                    <code>{r.conflicts.join(' · ')}</code>
                  </div>
                ))}
              </details>
            )}
            <form
              className="rail"
              onSubmit={(e) => {
                e.preventDefault();
                void inspect(owner, ref.trim());
              }}
            >
              <label className="lookup">
                <ReceiptText />
                <input
                  aria-label="Find order or deposit"
                  placeholder="Order or deposit ID"
                  value={ref}
                  required
                  onChange={(e) => {
                    reference(e.target.value);
                    select(undefined);
                  }}
                />
              </label>
              <button className="action">Inspect record</button>
            </form>
            {item && (
              <div className="inspect">
                <code>{item.id}</code>
                <h3>
                  {money(item.amount)} · {label(item.status)}
                </h3>
                {item.method && (
                  <p>
                    {label(item.method)} · Fee {money(item.fee)} · Gross {money(item.amount + item.fee)}
                  </p>
                )}
                {item.actions.length ? (
                  <form
                    key={item.id + mode}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const evidence = new FormData(e.currentTarget).get('evidence');
                      void run(async () => {
                        const result = await api(route, {
                          env,
                          action: 'finance',
                          owner: owner.owner,
                          id: item.id,
                          mode,
                          amount: item.amount,
                          evidence,
                          confirmed: true,
                          password: password(),
                        });
                        set(result);
                        select(undefined);
                        reference('');
                        tell('Review recorded. Check the journal and review history below.');
                      });
                    }}
                  >
                    <label>
                      Action
                      <select value={mode} onChange={(e) => decision(e.target.value)}>
                        {item.actions.map((k: string) => (
                          <option key={k} value={k}>
                            {decisions[k][0]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p>{decisions[mode][1]}</p>
                    <label>
                      Evidence reference
                      <input
                        name="evidence"
                        required
                        maxLength={96}
                        placeholder="Statement or provider case ID"
                      />
                    </label>
                    <label>
                      <input type="checkbox" required /> I checked the original record, amount and independent
                      evidence.
                    </label>
                    <button className="action primary">{decisions[mode][0]}</button>
                  </form>
                ) : (
                  <p>
                    No correction applies to this state. Review unsettled orders through Investigation and
                    pending deposits through Deposits.
                  </p>
                )}
              </div>
            )}
            <h3>Disputed and reversed funding</h3>
            {!info?.disputed?.length && <p>No outstanding disputes or reversals.</p>}
            {info?.disputed?.map((d: Row) => (
              <div key={d.id} className="line">
                <span>
                  {money(d.amount)} · {d.status}
                </span>
                <button className="try" onClick={() => inspect(owner, d.id)}>
                  {d.id}
                </button>
              </div>
            ))}
            <h3>Recent financial reviews</h3>
            {!info?.history?.length && <p>No adjustments recorded for this account period.</p>}
            {info?.history?.map((r: Row) => (
              <details key={r.id}>
                <summary>
                  {decisions[r.event]?.[0] || label(r.event)} · {money(r.amount)} · {display(r.created_at)}
                </summary>
                <p>
                  Record {r.reference} · Evidence {r.evidence} · Reviewed by {r.actor}
                </p>
                <small>Original entry {r.original_entry}</small>
                {r.adjustment && (
                  <p>
                    Journal entry {r.adjustment} · Change {money(r.available_delta)} · Balance after{' '}
                    {money(r.available)}
                  </p>
                )}
              </details>
            ))}
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      <p role="status">{busy ? 'Checking financial records…' : message}</p>
    </section>
  );
}

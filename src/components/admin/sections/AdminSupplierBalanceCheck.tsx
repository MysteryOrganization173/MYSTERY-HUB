import React, {useEffect, useRef, useState} from 'react';
import {commercialRequest} from '../../../services/commercialApi';
import type {supplierBalanceCheck} from '../../../../server/services/supplierBalanceCheck';

type Snapshot = Awaited<ReturnType<typeof supplierBalanceCheck>>;
const money = (minor:number) => `GH₵${(minor / 100).toFixed(2)}`;

function valid(value:Snapshot) {
  return value && Number.isFinite(Date.parse(value.observedAt)) &&
    Number.isSafeInteger(value.total) && value.total >= 0 &&
    (value.total === 0 || (Number.isSafeInteger(value.balanceMinor) && value.balanceMinor! >= 0)) &&
    Array.isArray(value.gaps) && Array.isArray(value.unknown) &&
    value.gaps.length + value.unknown.length <= value.total &&
    value.unknown.every(label => typeof label === 'string') &&
    value.gaps.every(row => typeof row?.label === 'string' && Number.isSafeInteger(row.costMinor) &&
      row.gapMinor > 0 && row.gapMinor === row.costMinor - value.balanceMinor!);
}

export function AdminSupplierBalanceCheck({token}:{token:string}) {
  const [snapshot,setSnapshot] = useState<Snapshot|null>(null);
  const [busy,setBusy] = useState(false), [error,setError] = useState(false);
  const request = useRef<AbortController|null>(null);
  useEffect(() => () => {request.current?.abort(); request.current=null;}, []);
  const load = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current=controller;
    const timer=setTimeout(() => controller.abort(), 15000);
    setBusy(true); setError(false); setSnapshot(null);
    try {
      const data = await commercialRequest('admin/commercial/supplier-balance-check',token,undefined,controller.signal);
      if (controller.signal.aborted || !valid(data)) throw Error();
      if (request.current === controller) setSnapshot(data);
    } catch {
      if (request.current === controller) setError(true);
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {request.current=null; setBusy(false);}
    }
  };
  return <section aria-label="SBH balance check" className="rounded-xl border border-slate-800 p-3 text-sm">
    <h3 className="font-semibold">SBH balance for standard data</h3>
    <p className="text-slate-400">Compare listed bundles with the wallet one order at a time. Other orders can change the balance.</p>
    <button type="button" className="min-h-11 text-emerald-300" disabled={busy} onClick={load}>
      {busy ? 'Checking…' : snapshot ? 'Refresh balance check' : 'Check bundle costs'}
    </button>
    {error && <p role="alert">Couldn’t verify the balance and costs. Try again in a minute.</p>}
    {snapshot && <div role="status" className="space-y-2">
      {snapshot.total === 0 ? <p>No standard bundles are listed.</p> : <>
        <p>{money(snapshot.balanceMinor!)} in SBH · Checked {new Date(snapshot.observedAt).toLocaleString('en-GH',{timeZone:'Africa/Accra'})} GMT</p>
        {snapshot.gaps.length > 0 ? <details>
          <summary className="cursor-pointer py-2 font-semibold text-amber-200">{snapshot.gaps.length} of {snapshot.total} listed bundles exceed the balance</summary>
          <ul>{snapshot.gaps.map(row => <li key={row.label} className="border-t border-slate-800 py-2">
            {row.label} · Costs {money(row.costMinor)} · <strong>{money(row.gapMinor)} short</strong>
          </li>)}</ul>
        </details> : snapshot.unknown.length < snapshot.total && <p>All verified costs fit the balance individually.</p>}
        {snapshot.unknown.length > 0 && <p className="text-amber-200">No verified SBH cost for {snapshot.unknown.join(', ')}.</p>}
      </>}
    </div>}
  </section>;
}

import {AdminDeliveryReport} from './AdminDeliveryReport';
import {AdminDirectRoutePolicy} from './AdminDirectRoutePolicy';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AdminSupplierBalanceCheck} from './AdminSupplierBalanceCheck';
import {commercialRequest} from '../../../services/commercialApi';
import {AdminPanel, AdminButton, StatusPill} from '../ui/AdminUi';
import {isSupplierRoutingOverview, type SupplierRoutingOverview} from '../../../../shared/supplierRouting';

const amount=(minor:string|null|undefined)=>minor==null?'Unavailable':`GH₵${(Number(minor)/100).toFixed(2)}`;
const time=(at:string|null|undefined)=>at?new Date(at).toLocaleString('en-GH',{timeZone:'Africa/Accra'}):'Unavailable';
const names = {data: 'Standard Data', airtime: 'Airtime', instant_bundle: 'Instant Bundles'};
/** Configuration only. This does not request supplier health, change routes or activate providers. */
export function AdminSupplierRouting({token}: {token: string}) {
  const [data, setData] = useState<{token: string; value: SupplierRoutingOverview} | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  const generation = useRef(0), controller = useRef<AbortController | null>(null), busy = useRef(false);
  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const id = ++generation.current, request = new AbortController(); controller.current = request;
    const timer = setTimeout(() => request.abort(), 10_000);
    setLoading(true); setError('');
    try {
      const value = await commercialRequest('admin/commercial/supplier-routing', token, undefined, request.signal);
      if (!isSupplierRoutingOverview(value)) throw Error('Invalid routing overview');
      if (id === generation.current && !request.signal.aborted) setData({token, value});
    } catch { if (id === generation.current) setError('Supplier routing refresh failed. Any displayed evidence is from the previous check.'); }
    finally { clearTimeout(timer); if (id === generation.current) {busy.current = false; setLoading(false);} }
  }, [token]);
  useEffect(() => {
    generation.current++; controller.current?.abort(); busy.current = false; setData(null); void refresh();
    return () => {generation.current++; controller.current?.abort(); busy.current = false;};
  }, [refresh]);
  const snapshot = data?.token === token ? data.value : null;
  return <AdminPanel title="Supplier Routing" description="Effective routes and funded checkout preferences" actions={<AdminButton disabled={loading} onClick={() => void refresh()}>{loading ? 'Loading…' : 'Refresh routing'}</AdminButton>}>
    <div className="min-w-0 space-y-4">
      <p className="text-sm text-slate-300">These are configured routes. Check Service readiness for current availability.</p>
      <AdminSupplierBalanceCheck key={`balance-${token}`} token={token}/>
      <AdminDeliveryReport key={token} token={token}/>
      {loading && <p role="status">Loading supplier routes…</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {snapshot && <>
        <div className="grid gap-3 lg:grid-cols-2">{snapshot.providers.map(provider => <section key={provider.id} className="min-w-0 space-y-2 rounded-xl border border-slate-800 p-3">
          <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{provider.name}</h3><StatusPill tone={provider.acceptsNewOrders ? 'success' : 'warning'}>{provider.acceptsNewOrders ? 'Configured route' : 'Inactive / unavailable'}</StatusPill></div>
          <p className="break-words text-xs text-slate-400">{provider.id}</p>
          <p className="text-sm">Implemented: {provider.implementedServices.map(s => names[s]).join(', ') || 'None'}<br/>Planned: {provider.plannedServices.map(s => names[s]).join(', ') || 'None'}<br/>Networks: {provider.networks.join(', ').toUpperCase() || 'Not qualified'}</p>
          <p className="text-sm text-slate-400">Configured: {provider.configured ? 'Yes' : 'No'} · Qualified adapter: {provider.qualified ? 'Yes' : 'No'}</p>
          <p className="text-sm text-amber-200">{provider.restriction}</p>
        </section>)}</div>
        {!!snapshot.proposedExpansions?.length&&<details className="rounded-xl border border-slate-800 p-3 text-sm">
          <summary className="min-h-11 content-center font-semibold">Proposed Data additions</summary>
          <p className="text-slate-400">These prices are proposals. Supplier qualification, funding and commercial approval are pending.</p>
          <ul className="divide-y divide-slate-800">
            {snapshot.proposedExpansions.map(product=><li key={product.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span className="font-medium">{product.id.toUpperCase()}</span>
              <span>Regular {amount(String(product.regularMinor))} · December proposal {amount(String(product.decemberMinor))}</span>
            </li>)}
          </ul>
        </details>}
        {snapshot.policy && <AdminDirectRoutePolicy key={snapshot.policy.revision} confirmed={snapshot.policy} token={token} refresh={()=>void refresh()}/>}
        {snapshot.funding && <section className="space-y-2 rounded-xl border border-slate-800 p-3 text-sm" aria-label="Supplier funding">
          <h3 className="font-semibold">Supplier funding</h3>
          <p className="text-slate-300">{{disabled: 'Admission is disabled.', unavailable: 'Funding records are unavailable. Checkout cannot confirm funding.', awaiting_observation: 'Waiting for a fresh supplier balance.', awaiting_qualification: 'Opening supplier obligations need review. Admission remains blocked.', enforcing: 'Funding admission is enforced.'}[snapshot.funding.state]}</p>
          {snapshot.funding.wallets.map(wallet => <dl key={wallet.provider} className="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-300">
            <dt>Supplier</dt><dd>{snapshot.providers.find(p=>p.id===wallet.provider)?.name || wallet.provider}</dd>
            <dt>Last balance check</dt><dd>{time(wallet.observedAt)} {wallet.observationFresh===false&&wallet.observedAt&&<StatusPill tone="warning">Stale</StatusPill>}</dd>
            <dt>Observed wallet balance</dt><dd>{amount(wallet.observedMinor)}</dd>
            <dt>Opening exposure</dt><dd>{amount(wallet.openingExposureMinor)}</dd>
            {wallet.developerCommittedMinor !== undefined && <><dt>Developer obligations</dt><dd>{amount(wallet.developerCommittedMinor)}</dd></>}
            <dt>Available funding</dt><dd>{wallet.availableMinor === null ? 'Needs fresh balance or review' : `GH₵${(Number(wallet.availableMinor) / 100).toFixed(2)}`}</dd>
            <dt>Supplier reserve</dt><dd>GH₵{(Number(wallet.reserveMinor) / 100).toFixed(2)}</dd>
            <dt>Open commitments</dt><dd>{wallet.openCount} · GH₵{(Number(wallet.committedMinor) / 100).toFixed(2)}</dd>
            <dt>Debit evidence pending</dt><dd>{wallet.deductionUnconfirmedCount}</dd>
            {wallet.agedOpenCount!=null&&<><dt>Commitments over 24 hours</dt><dd>{wallet.agedOpenCount}</dd></>}
            {wallet.oldestOpenAt&&<><dt>Oldest open commitment</dt><dd>{time(wallet.oldestOpenAt)}</dd></>}
          </dl>)}
        </section>}
        <ul className="grid gap-2 text-sm sm:grid-cols-3" aria-label="Effective telecom routes">{snapshot.routes.map(route => <li key={`${route.service}:${route.network}`} className="min-w-0 rounded-lg bg-slate-950 p-3"><span className="block font-medium">{names[route.service]} · {route.network.toUpperCase()}</span><span className="text-slate-400">{snapshot.providers.find(p => p.id === route.providerId)?.name || 'Unknown supplier'}</span></li>)}</ul>
        <p className="text-xs text-slate-400">Existing orders retain their original supplier. No automatic failover. AFA, Results Checkers and Marketplace retain their separate workflows. Saving preferences does not activate a supplier.</p>
      </>}
    </div>
  </AdminPanel>;
}

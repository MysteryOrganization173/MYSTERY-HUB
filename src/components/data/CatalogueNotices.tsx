import React from 'react';
import { Clock, PauseCircle, Wrench } from 'lucide-react';
import { restorationLine, scopeLabel } from '../../../shared/serviceControls';
import { serviceControl, type ServiceStatus } from '../../hooks/useServiceStatus';
import type { NetworkId } from '../../types';
import { DATA_NETWORK_CHOICES } from './DataNetworkSelector';
import { TILE_NETWORK_COLOR } from './DataBundleTile';

export function CatalogueNotices({ service, selected, status }: {
  service: 'data' | 'instant_bundle';
  selected: NetworkId | 'all';
  status: ServiceStatus;
}) {
  return <>{DATA_NETWORK_CHOICES.map(({ id }) => {
    if (id === 'all' || (selected !== 'all' && selected !== id)) return null;
    const control = serviceControl(service, id, status);
    // A selected blocked network already has its own detailed maintenance screen.
    if (!control || (selected !== 'all' && control.blocksPurchases)) return null;
    const label = scopeLabel(control.scope);
    const heading = label + (control.blocksPurchases ? ' Unavailable' : ' Delayed');
    const Icon = control.state === 'maintenance' ? Wrench : control.blocksPurchases ? PauseCircle : Clock;
    const restoration = restorationLine(control.expectedRestoration, status.serverDate, control.blocksPurchases);
    const title = control.title && control.title !== heading && control.title !== label + ' service update' && control.title !== control.message ? control.title : null;
    const date = control.expectedRestoration;
    const shortDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
      ? new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      : null;
    const summary = (
      <span className="block min-w-0">
        <span className="flex items-center gap-2 text-base font-bold text-white">
          <Icon aria-hidden="true" className="size-4 shrink-0" />{heading}
        </span>
        {restoration && <span className="block">{restoration.overdue || !shortDate ? restoration.label
          : (control.blocksPurchases ? 'Expected back ' : 'Expected normal service by ') + shortDate}</span>}
      </span>
    );
    return (
      <section key={control.scope} role="note" data-svc-state={control.state}
        className="mh-ds-status rounded-xl px-3 text-sm leading-5 text-slate-200"
        style={{ '--net': TILE_NETWORK_COLOR[id] } as React.CSSProperties}>
        {title || control.message ? (
          <details open={selected !== 'all'}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-2">
              {summary}
              <span className="shrink-0 underline underline-offset-2">Details</span>
            </summary>
            <div className="border-t border-white/10 py-2">
              {title && <p className="font-semibold">{title}</p>}
              {control.message && <p>{control.message}</p>}
            </div>
          </details>
        ) : <div className="py-2">{summary}</div>}
      </section>
    );
  })}</>;
}

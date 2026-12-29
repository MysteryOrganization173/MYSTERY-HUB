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
    return (
      <section key={control.scope} role="note" data-svc-state={control.state}
        className="mh-ds-status rounded-2xl p-3 sm:p-4 text-sm leading-relaxed text-slate-200"
        style={{ '--net': TILE_NETWORK_COLOR[id] } as React.CSSProperties}>
        <h3 className="flex items-center gap-2 text-base font-bold text-white">
          <Icon aria-hidden="true" className="size-5 shrink-0" />{heading}
        </h3>
        {control.title && control.title !== heading && control.title !== label + ' service update' && control.title !== control.message &&
          <p className="font-semibold">{control.title}</p>}
        {control.message && <p>{control.message}</p>}
        {restoration && <p className="font-semibold text-white">{restoration.label}</p>}
      </section>
    );
  })}</>;
}

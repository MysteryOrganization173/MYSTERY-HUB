export type OperatingMode = 'DATA_ONLY' | 'FULL_PLATFORM';
export interface OperatingStatus {
  mode: OperatingMode;
  revision: string;
  newPaystackPayments: boolean;
  provisionalRecovery?: true;
  provisionalAccounts?: true;
}

export const restrictedStatus: OperatingStatus = { mode: 'DATA_ONLY', revision: 'unavailable', newPaystackPayments: false };
export const provisionalStatus: OperatingStatus = {
  mode: 'DATA_ONLY', revision: 'provisional-recovery', newPaystackPayments: false, provisionalRecovery: true,
};
export const paymentPausedMessage = 'New payments are temporarily unavailable. You can still track an existing order or contact support.';
export const servicePausedMessage = 'This service is temporarily unavailable. Data bundles, order tracking and support remain available.';

export function dataPublicPage(path: string, query: URLSearchParams): boolean {
  if (['owner_preview','isolated_template_preview','preview_template_id','editor_channel','editor_site'].some(key => query.has(key))) return false;
  if (/^\/results-checkers\/?$/i.test(path)) {
    const reference = query.get('order') ?? query.get('reference') ?? query.get('trxref');
    return typeof reference === 'string' && /^[A-Za-z0-9_-]{4,100}$/.test(reference);
  }
  return /^\/(?:index\.html|(?:data|orders|help|admin|app)(?:\/index\.html)?\/?)?$/i.test(path);
}

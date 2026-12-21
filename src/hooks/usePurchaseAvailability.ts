import { useWebsitePresentation } from '../context/WebsitePresentation';
import { useSignedInUser } from '../context/AppContext';
import { useOperatingMode } from '../context/OperatingMode';

/**
 * Whether a customer can start a new payment for a bundle right now, from the server's operating status
 * (GET /api/operating-mode, read once at start-up and again when the tab returns). Presentation only: checkout and the
 * server enforce the pause on their own, whatever this says.
 * - New Paystack payments on: yes.
 * - Paused, DATA_ONLY: no (Wallet is not offered in Data-only checkout).
 * - Paused, FULL_PLATFORM: only a signed-in customer's standard Data, which checkout can still pay from Wallet balance.
 */
export function usePurchasesOpen(kind: 'data' | 'instant' = 'data'): boolean {
  const { mode, newPaystackPayments } = useOperatingMode();
  const user = useSignedInUser();
  const presentation = useWebsitePresentation();
  return newPaystackPayments || (presentation === 'FULL_WEBSITE' && mode === 'FULL_PLATFORM' && kind === 'data' && Boolean(user));
}

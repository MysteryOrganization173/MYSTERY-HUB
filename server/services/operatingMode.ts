import { randomUUID } from 'node:crypto';
import { FinanceError, FinanceStore } from '../db/financeStore.js';
import { underNodeTest } from '../../shared/testRuntime.js';
import { restrictedStatus, type OperatingMode, type OperatingStatus } from '../../shared/operatingMode.js';

const key = 'platform-operating-mode';
const modes: OperatingMode[] = ['DATA_ONLY', 'FULL_PLATFORM'];

export function newPaystackPaymentsAllowed() {
  const flag = process.env.PAYSTACK_NEW_CHECKOUT_ENABLED;
  if (flag !== undefined) return flag === 'true' &&
    (underNodeTest || process.env.NODE_ENV !== 'production' || process.env.PAYSTACK_SECRET_KEY?.trim().startsWith('sk_live_') === true);
  return underNodeTest || process.env.NODE_ENV !== 'production';
}

function configuredDefault(): OperatingMode {
  const flag = process.env.PLATFORM_OPERATING_MODE;
  if (flag === 'FULL_PLATFORM' || flag === 'DATA_ONLY') return flag;
  if (flag !== undefined || (!underNodeTest && process.env.NODE_ENV === 'production')) return 'DATA_ONLY';
  return 'FULL_PLATFORM';
}

function resolved(saved: unknown): Pick<OperatingStatus, 'mode' | 'revision'> {
  if (saved == null) {
    const mode = configuredDefault();
    return { mode, revision: 'default:' + mode };
  }
  const value = saved as Partial<OperatingStatus>;
  return modes.includes(value.mode!) && typeof value.revision === 'string' && value.revision.length > 0
    ? { mode: value.mode!, revision: value.revision } : restrictedStatus;
}

// A short bounded read cache keeps public traffic off commercial settings. A failed refresh restricts access.
let snapshot: { value: Pick<OperatingStatus, 'mode' | 'revision'>; expires: number } | undefined;
let pending: Promise<Pick<OperatingStatus, 'mode' | 'revision'>> | undefined;
let generation = 0;
export async function operatingStatus(): Promise<OperatingStatus> {
  if (!snapshot || snapshot.expires <= Date.now()) {
    if (!pending) {
      const current = generation;
      const request = FinanceStore.readConfig(key).then(resolved, () => restrictedStatus).then(value => {
        if (generation === current) snapshot = { value, expires: Date.now() + 3_000 };
        return snapshot?.value ?? restrictedStatus;
      }).finally(() => { if (pending === request) pending = undefined; });
      pending = request;
    }
    await pending;
  }
  const value = snapshot?.value ?? restrictedStatus;
  return { ...value, newPaystackPayments: value.revision !== 'unavailable' && newPaystackPaymentsAllowed() };
}

export async function saveOperatingMode(actor: string, input: Record<string, unknown> | undefined) {
  if (!input || !modes.includes(input.mode as OperatingMode) || input.confirmation !== input.mode ||
      typeof input.expectedRevision !== 'string' || Object.keys(input).some(k => !['mode','confirmation','expectedRevision'].includes(k))) {
    throw new FinanceError('Choose a mode and type its exact name to confirm.');
  }
  const value = await FinanceStore.transaction(actor, async tx => {
    if (tx.client) await tx.client.query("SELECT pg_advisory_xact_lock(hashtext('platform-operating-mode'))");
    const previous = resolved(await tx.config(key));
    if (previous.revision !== input.expectedRevision) throw new FinanceError('Operating mode changed. Refresh before saving.', 409);
    if (previous.mode === input.mode) return previous;
    const next = { mode: input.mode as OperatingMode, revision: randomUUID() };
    await tx.saveConfig(key, next);
    await tx.audit(actor, 'platform_operating_mode_changed', key, { previous, next });
    return next;
  });
  generation++;
  pending = undefined;
  snapshot = { value, expires: Date.now() + 3_000 };
  return { ...value, newPaystackPayments: newPaystackPaymentsAllowed() };
}

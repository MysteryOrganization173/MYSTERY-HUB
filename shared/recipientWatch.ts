import type {RecipientEligibilityOutcome} from './recipientEligibility';
export const RECIPIENT_WATCH_CONSENT = 'eligibility-v1';
export const RECIPIENT_READY_TEMPLATE = 'recipient-ready-v1';
export const WATCH_STATES = ['active','eligible','expired','cancelled'] as const;

export type RecipientWatchState = typeof WATCH_STATES[number];
export type RecipientWatchOutcome = Exclude<RecipientEligibilityOutcome,'verification_required'|'verification_submitted'|'verification_pending'>;
export interface RecipientWatchView {
 id: string;
 productId: string;
 ending: string;
 state: RecipientWatchState;
 createdAt: string;
 expiresAt: string;
 lastCheckAt: string|null;
 lastSuccessfulCheckAt: string|null;
 nextCheckAt: string|null;
 outcome: RecipientWatchOutcome|null;
 attempts: number;
 notification: 'waiting'|'in_app'|'queued'|'suppressed'|'failed';
 pushDelivery: 'queued'|'accepted'|'failed'|'suppressed'|null;
}

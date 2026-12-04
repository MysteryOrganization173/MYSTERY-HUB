/** Providers emit only outcomes that their qualified contract establishes. */
export type RecipientEligibilityOutcome =
 | 'eligible' | 'ineligible' | 'verification_required' | 'verification_submitted' | 'verification_pending'
 | 'technical_failure' | 'supplier_unavailable' | 'unknown' | 'unsupported';

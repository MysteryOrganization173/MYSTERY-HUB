import { randomUUID } from 'node:crypto';
import { defaultWebsitePresentation, parseWebsitePresentation, websitePresentationOverride, type WebsitePresentation } from '../../shared/websitePresentation.js';
import { FinanceError, FinanceStore } from '../db/financeStore.js';

const key = 'website-presentation';
type Preference = { presentation: WebsitePresentation; revision: string };
const fallback: Preference = { presentation: defaultWebsitePresentation, revision: 'default' };

function preference(value: unknown): Preference {
  if (value && typeof value === 'object' && 'presentation' in value && 'revision' in value) {
    const presentation = parseWebsitePresentation(value.presentation);
    if (presentation && typeof value.revision === 'string' && value.revision.length > 0) return { presentation, revision: value.revision };
  }
  return fallback;
}

function effective(saved: Preference) {
  const override = websitePresentationOverride(process.env.VITE_WEBSITE_PRESENTATION);
  return { ...saved, presentation: override ?? saved.presentation, source: override ? 'deployment' as const : 'preference' as const };
}

let snapshot: { saved: Preference; expires: number; unavailable?: boolean } | undefined;
let pending: Promise<Preference> | undefined;
let generation = 0;

export async function websitePresentation(useSaved = true) {
  const override = websitePresentationOverride(process.env.VITE_WEBSITE_PRESENTATION);
  if (override) return override;
  if (!useSaved) return defaultWebsitePresentation;
  if (!snapshot || snapshot.expires <= Date.now()) {
    if (!pending) {
      const started = generation;
      let unavailable = false;
      const request = FinanceStore.readConfig(key).then(preference, () => { unavailable = true; return fallback; }).then(saved => {
        if (started === generation) snapshot = { saved, unavailable, expires: Date.now() + 15_000 };
        return snapshot?.saved ?? fallback;
      }).finally(() => { if (pending === request) pending = undefined; });
      pending = request;
    }
    await pending;
  }
  return snapshot?.saved.presentation ?? defaultWebsitePresentation;
}

// Unlike general storefront fallback, public discovery needs an affirmative presentation.
export async function confirmedFullWebsite() {
  const override = websitePresentationOverride(process.env.VITE_WEBSITE_PRESENTATION);
  if (override) return override === 'FULL_WEBSITE';
  await websitePresentation();
  return snapshot?.saved.presentation === 'FULL_WEBSITE' && !snapshot.unavailable;
}

export async function adminWebsitePresentation() {
  const saved = preference(await FinanceStore.readConfig(key));
  return effective(saved);
}

export async function saveWebsitePresentation(actor: string, input: Record<string, unknown> | undefined) {
  const presentation = parseWebsitePresentation(input?.presentation);
  if (!presentation || input?.confirmation !== presentation || typeof input.expectedRevision !== 'string' ||
      Object.keys(input).some(field => !['presentation', 'confirmation', 'expectedRevision'].includes(field))) {
    throw new FinanceError('Choose a presentation and type its exact name to confirm.');
  }
  if (websitePresentationOverride(process.env.VITE_WEBSITE_PRESENTATION)) {
    throw new FinanceError('Remove the deployment override before changing the website presentation here.', 409);
  }
  const saved = await FinanceStore.transaction(actor, async tx => {
    if (tx.client) await tx.client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const previous = preference(await tx.config(key));
    if (previous.revision !== input.expectedRevision) throw new FinanceError('Website presentation changed. Refresh before saving.', 409);
    if (previous.presentation === presentation) return previous;
    const next = { presentation, revision: randomUUID() };
    await tx.saveConfig(key, next);
    await tx.audit(actor, 'website_presentation_changed', key, { previous, next });
    return next;
  }, { ensureAccount: false });
  generation++;
  pending = undefined;
  snapshot = { saved, expires: Date.now() + 15_000 };
  return effective(saved);
}

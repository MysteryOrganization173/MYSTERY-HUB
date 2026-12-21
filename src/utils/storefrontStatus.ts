import { restrictedStatus, type OperatingStatus } from '../../shared/operatingMode';
import { defaultWebsitePresentation, parseWebsitePresentation, websitePresentationOverride, type WebsitePresentation } from '../../shared/websitePresentation';

export interface StorefrontStatus {
  operating: OperatingStatus;
  presentation: WebsitePresentation;
  provisionalRecovery: boolean;
}

export function resolveStorefrontStatus(raw: unknown, deployed: unknown, provisional = false): StorefrontStatus {
  const answer = raw && typeof raw === 'object' ? raw as Partial<OperatingStatus> & {
    databaseAvailable?: unknown;
    presentation?: unknown;
    provisionalRecovery?: unknown;
  } : undefined;
  const provisionalRecovery = provisional || answer?.provisionalRecovery === true;
  const apiPresentation = parseWebsitePresentation(answer?.presentation);
  const presentation = websitePresentationOverride(deployed) ?? apiPresentation ?? defaultWebsitePresentation;
  // An older API revision cannot vouch for database readiness.
  if (provisionalRecovery || !apiPresentation || answer?.databaseAvailable !== true ||
      (answer.mode !== 'DATA_ONLY' && answer.mode !== 'FULL_PLATFORM') ||
      typeof answer.revision !== 'string' || !answer.revision || answer.revision === 'unavailable' ||
      typeof answer.newPaystackPayments !== 'boolean') {
    return { operating: restrictedStatus, presentation, provisionalRecovery };
  }
  return {
    operating: { mode: answer.mode, revision: answer.revision, newPaystackPayments: answer.newPaystackPayments },
    presentation, provisionalRecovery,
  };
}

import { restrictedStatus, type OperatingStatus } from '../../shared/operatingMode';
import { defaultWebsitePresentation, parseWebsitePresentation, websitePresentationOverride, type WebsitePresentation } from '../../shared/websitePresentation';

export interface StorefrontStatus {
  operating: OperatingStatus;
  presentation: WebsitePresentation;
  remotePresentation?: WebsitePresentation;
  provisionalRecovery: boolean;
}

export function resolveStorefrontStatus(raw: unknown, deployed: unknown, provisional = false): StorefrontStatus {
  const answer = raw && typeof raw === 'object' ? raw as Partial<OperatingStatus> & {
    databaseAvailable?: unknown;
    presentation?: unknown;
    provisionalRecovery?: unknown;
    provisionalAccounts?: unknown;
  } : undefined;
  const provisionalRecovery = provisional || answer?.provisionalRecovery === true;
  const apiPresentation = parseWebsitePresentation(answer?.presentation);
  const presentation = websitePresentationOverride(deployed) ?? apiPresentation ?? defaultWebsitePresentation;
  if (!provisionalRecovery && answer?.provisionalAccounts === true && answer.databaseAvailable === true &&
      answer.mode === 'DATA_ONLY' && answer.newPaystackPayments === false && apiPresentation === 'DATA_ONLY_WEBSITE') {
    return { operating: { mode:'DATA_ONLY', revision:'provisional-accounts-v1', newPaystackPayments:false, provisionalAccounts:true },
      presentation:'DATA_ONLY_WEBSITE', provisionalRecovery:false };
  }
  // An older API revision cannot vouch for database readiness.
  if (provisionalRecovery || answer?.provisionalAccounts === true || !apiPresentation || answer?.databaseAvailable !== true ||
      (answer.mode !== 'DATA_ONLY' && answer.mode !== 'FULL_PLATFORM') ||
      typeof answer.revision !== 'string' || !answer.revision || answer.revision === 'unavailable' ||
      typeof answer.newPaystackPayments !== 'boolean') {
    return { operating: restrictedStatus, presentation, provisionalRecovery, remotePresentation: apiPresentation };
  }
  return {
    operating: { mode: answer.mode, revision: answer.revision, newPaystackPayments: answer.newPaystackPayments },
    presentation, provisionalRecovery, remotePresentation: apiPresentation,
  };
}

import { createContext, useContext } from 'react';
import { websitePresentationOverride } from '../../shared/websitePresentation';
import type { StorefrontStatus } from '../utils/storefrontStatus';

export const enabled =
  import.meta.env?.VITE_TOOLS_ENABLED === 'true' && import.meta.env?.VITE_DATABASE_PROVISIONAL_RECOVERY !== 'true';
export const toolsPath = /^\/tools(?:\/|$)/;
export const ToolsVisibility = createContext(false);
export const useToolsVisibility = () => useContext(ToolsVisibility);

// Never use the storefront's optimistic default presentation as approval.
// A failed refresh may preserve an open local editor but cannot grant new access.
export function allowTools(status: StorefrontStatus, deployed: unknown, alreadyOpen = false) {
  if (
    status.provisionalRecovery ||
    status.operating.provisionalAccounts ||
    status.presentation !== 'FULL_WEBSITE' ||
    status.remotePresentation === 'DATA_ONLY_WEBSITE'
  )
    return false;
  if (websitePresentationOverride(deployed) === 'FULL_WEBSITE') return true;
  if (status.operating.revision === 'unavailable') return alreadyOpen;
  return status.remotePresentation === 'FULL_WEBSITE';
}

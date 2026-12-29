import { createContext, useContext } from 'react';
import type { StorefrontStatus } from '../utils/storefrontStatus';

export const enabled =
  import.meta.env?.VITE_TOOLS_ENABLED === 'true' && import.meta.env?.VITE_DATABASE_PROVISIONAL_RECOVERY !== 'true';
export const toolsPath = /^\/tools(?:\/|$)/;
export const ToolsVisibility = createContext(false);
export const useToolsVisibility = () => useContext(ToolsVisibility);

// Local processing is independent of storefront and payment readiness.
export function allowTools(status: StorefrontStatus) {
  return !status.provisionalRecovery && !status.operating.provisionalAccounts;
}

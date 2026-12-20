import { createContext, useContext } from 'react';
import type { OperatingStatus } from '../../shared/operatingMode';

export const OperatingModeContext = createContext<OperatingStatus>({mode:'FULL_PLATFORM',revision:'default',newPaystackPayments:true});
export const useOperatingMode = () => useContext(OperatingModeContext);

export const useDatabaseAvailable = () => useOperatingMode().revision !== 'unavailable';
export const useFullOperations = () => {
  const status = useOperatingMode();
  return status.revision !== 'unavailable' && status.mode === 'FULL_PLATFORM';
};

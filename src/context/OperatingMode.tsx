import { createContext, useContext } from 'react';
import type { OperatingStatus } from '../../shared/operatingMode';

export const OperatingModeContext = createContext<OperatingStatus>({mode:'FULL_PLATFORM',revision:'default',newPaystackPayments:true});
export const useOperatingMode = () => useContext(OperatingModeContext);

import { createContext, useContext } from 'react';
import { defaultWebsitePresentation, type WebsitePresentation } from '../../shared/websitePresentation';

export const WebsitePresentationContext = createContext<WebsitePresentation>(defaultWebsitePresentation);
export const useWebsitePresentation = () => useContext(WebsitePresentationContext);

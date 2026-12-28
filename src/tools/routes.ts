export const enabled =
  import.meta.env?.VITE_TOOLS_ENABLED === 'true' &&
  import.meta.env?.VITE_WEBSITE_PRESENTATION === 'FULL_WEBSITE' &&
  import.meta.env?.VITE_DATABASE_PROVISIONAL_RECOVERY !== 'true';
export const toolsPath = /^\/tools(?:\/|$)/;

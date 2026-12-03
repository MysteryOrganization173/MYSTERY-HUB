/** A safe public profile link from an owner's saved handle or URL; '' when it isn't one. */
export function websiteSocialUrl(network: 'instagram'|'facebook'|'tiktok', value?: string): string {
  if(!value) return '';
  const raw=value.trim();
  const domains={instagram:'instagram.com',facebook:'facebook.com',tiktok:'tiktok.com'};
  if(/^https?:\/\//.test(raw)) {
    try{const url=new URL(raw);if(!url.username && !url.password && [domains[network],`www.${domains[network]}`].includes(url.hostname))return url.href;}catch{}
    return '';
  }
  if(!/^@?[a-zA-Z0-9_.-]+$/.test(raw))return '';
  return `https://www.${domains[network]}/${network==='tiktok'?'@':''}${raw.replace(/^@/,'')}`;
}

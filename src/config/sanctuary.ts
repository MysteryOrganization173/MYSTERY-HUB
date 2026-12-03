import type {SiteContent, TemplateItem} from '../types/index.js';

/**
 * Sanctuary (V3.8): how a church's existing website content reads as a church website. Nothing here stores new
 * data. A gathering is an ordinary saved item: its group (`category`) says when or who it is for and its `tag`
 * holds the time the owner wrote. An item whose group names a day is a weekly service; any other group (Youth,
 * Choir, Men's fellowship) is a ministry. The day and time stay the owner's own words, never parsed into a schedule.
 */
export const CHURCH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const DAY = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|wed|thurs|thur|thu|fri|sat)s?\b/i;
const WEEKLY = /\b(weekdays?|weekends?|daily|every\s*day|midweek|mid-week|weekly|monthly|month)\b/i;
const PLAIN_DAY = new RegExp(`^${DAY.source}$`, 'i');
const INDEX: Record<string, number> = {sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6};

/** 0 (Sunday) to 6 for a named day, 7 for another regular rhythm ("Weekdays", "Monthly"), -1 for a ministry group. */
export function churchDayIndex(group?: string): number {
  const text = (group || '').trim();
  if (!text) return -1;
  const day = text.match(DAY);
  if (day) return INDEX[day[1].toLowerCase().slice(0, 3)];
  return WEEKLY.test(text) ? 7 : -1;
}

export interface ChurchServiceGroup {day: string; items: TemplateItem[]}
/**
 * Weekly services grouped by day, Sunday first, then by the first time written.
 * Items keep the owner's order inside a day when no time can be compared.
 */
export function churchServices(items: readonly TemplateItem[]): ChurchServiceGroup[] {
  const services = items.map((item, order) => ({item, order, day: churchDayIndex(item.category)})).filter(s => s.day >= 0);
  services.sort((a, b) => a.day - b.day || churchTimeMinutes(a.item.tag) - churchTimeMinutes(b.item.tag) || a.order - b.order);
  const groups: ChurchServiceGroup[] = [];
  for (const s of services) {
    // A plain day name ("Sundays", "wed") reads as the day itself; anything more ("Last Friday of the month",
    // "Monthly") keeps the owner's wording and its own heading, so no detail is lost by grouping.
    const written = (s.item.category || '').trim();
    const label = s.day < 7 && PLAIN_DAY.test(written) ? CHURCH_DAYS[s.day] : written;
    const last = groups[groups.length - 1];
    if (last && last.day.toLowerCase() === label.toLowerCase()) last.items.push(s.item);
    else groups.push({day: label, items: [s.item]});
  }
  return groups;
}
/** Where a gathering appears on the page, said to the owner as they type its day or group. */
export function churchItemPlacement(group?: string): string {
  if (!(group || '').trim()) return 'Add a day such as Sunday to list it under Service times, or a group such as Youth to list it under Ministries.';
  const day = churchDayIndex(group);
  return day >= 0 ? `Visitors see this under Service times${day < 7 ? `, on ${CHURCH_DAYS[day]}` : ''}.` : 'Visitors see this under Ministries & groups.';
}
export const churchMinistries = (items: readonly TemplateItem[]) => items.filter(item => churchDayIndex(item.category) < 0);

/** Minutes after midnight of the first clock time in free text ("7:30 am", "18:30", "6pm"), for ordering only. */
export function churchTimeMinutes(text?: string): number {
  const match = (text || '').match(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i);
  if (!match) return 24 * 60;
  let hour = Number(match[1]) % 24;
  const minute = Number(match[2] || 0), suffix = (match[3] || '').toLowerCase().replace(/\./g, '');
  if (suffix === 'pm' && hour < 12) hour += 12;
  if (suffix === 'am' && hour === 12) hour = 0;
  return hour * 60 + Math.min(minute, 59);
}

/** The first services a visitor needs, for the strip under the welcome photo: at most four, Sundays first. */
export function churchServiceHighlights(items: readonly TemplateItem[], limit = 4): Array<{day: string; time: string; name: string; id?: string}> {
  return churchServices(items).flatMap(group => group.items.map(item => ({day: group.day, time: (item.tag || '').trim(), name: item.name, id: item.id}))).slice(0, limit);
}

export type ChurchWatchPlatform = 'youtube' | 'facebook' | 'tiktok' | 'instagram' | 'mixlr' | 'audio' | 'link';
export interface ChurchWatchLink {platform: ChurchWatchPlatform; label: string; url: string}
const MEDIA_HOSTS: Array<[RegExp, ChurchWatchPlatform, string]> = [
  [/(^|\.)youtube\.com$|^youtu\.be$/, 'youtube', 'YouTube'],
  [/(^|\.)facebook\.com$|^fb\.watch$/, 'facebook', 'Facebook'],
  [/(^|\.)tiktok\.com$/, 'tiktok', 'TikTok'],
  [/(^|\.)instagram\.com$/, 'instagram', 'Instagram'],
  [/(^|\.)mixlr\.com$/, 'mixlr', 'Mixlr'],
  [/^open\.spotify\.com$|^podcasts\.apple\.com$/, 'audio', 'Podcast'],
];
export function churchMediaPlatform(url?: string): {platform: ChurchWatchPlatform; label: string} | null {
  if (!url || !/^https:\/\//i.test(url.trim())) return null;
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    const hit = MEDIA_HOSTS.find(([pattern]) => pattern.test(host));
    return hit ? {platform: hit[1], label: hit[2]} : null;
  } catch { return null; }
}

/**
 * Where visitors can watch or listen, from links the owner already saves: the main button's link when it points at a
 * media platform, then the Facebook, TikTok and Instagram accounts. Nothing is embedded or loaded until a visitor taps.
 */
export function churchWatchLinks(content: Partial<SiteContent> | undefined, socialUrl: (network: 'instagram' | 'facebook' | 'tiktok', value?: string) => string): ChurchWatchLink[] {
  if (!content) return [];
  const links: ChurchWatchLink[] = [];
  const main = churchMediaPlatform(content.ctaTarget);
  if (main) links.push({platform: main.platform, label: main.label, url: content.ctaTarget!.trim()});
  for (const network of ['facebook', 'tiktok', 'instagram'] as const) {
    const url = socialUrl(network, content.social?.[network]);
    if (url && !links.some(l => l.platform === network)) links.push({platform: network, label: network === 'tiktok' ? 'TikTok' : network === 'facebook' ? 'Facebook' : 'Instagram', url});
  }
  return links;
}

export type ChurchRoutineArea = 'items' | 'media' | 'social' | 'hours';
export interface ChurchRoutineShortcut {area: ChurchRoutineArea; label: string; value: string; note: string}
/**
 * Business Workspace shortcuts for the updates a church makes most weeks. Each opens the matching editor area, so
 * changes go through the same draft, review and publish steps as every other edit. Counts come from saved content.
 */
export function churchRoutineShortcuts(content: Partial<SiteContent> | undefined, socialUrl: Parameters<typeof churchWatchLinks>[1]): ChurchRoutineShortcut[] {
  const items = (content?.items || []).filter(item => !item.isExample);
  const services = items.filter(item => churchDayIndex(item.category) >= 0).length, ministries = items.length - services;
  const photos = content?.gallery?.length || 0, watch = churchWatchLinks(content, socialUrl).length, notes = content?.features?.length || 0;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return [
    {area: 'items', label: 'Service times & ministries', value: count(services, 'service', 'services'), note: ministries ? count(ministries, 'ministry', 'ministries') : 'Add a day and time to each'},
    {area: 'media', label: 'Programme flyers & photos', value: `${photos} of 6`, note: photos ? 'Swap in this month’s flyer' : 'Add a flyer or photo'},
    {area: 'social', label: 'Watch online links', value: watch ? count(watch, 'link', 'links') : 'None yet', note: 'YouTube, Facebook, TikTok, Mixlr'},
    {area: 'hours', label: 'Plan your visit', value: notes ? count(notes, 'note', 'notes') : 'Not started', note: 'What to expect and office hours'},
  ];
}

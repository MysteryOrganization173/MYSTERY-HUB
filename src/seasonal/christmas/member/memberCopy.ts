import type { SeasonPhase } from '../../../../shared/seasonal';

/** One line under the name, for each day of the season. */
export const MEMBER_LINE: Record<SeasonPhase, string> = {
  before: 'Your digital world, wrapped for the season.',
  'christmas-season': 'Your digital world, wrapped for the season.',
  'christmas-day': 'Merry Christmas! Today is for the people you love.',
  'boxing-day': 'Happy Boxing Day. Rest, visit and keep in touch.',
  'year-end': 'Wrapping up the year together.',
  'new-years-eve': 'Tonight we welcome 2027 together.',
  'new-years-day': 'Happy New Year! A bright start to 2027.',
  'new-year': 'Your digital world, ready for the new year.',
  after: 'Your digital world, ready for the new year.',
};

/** The sign-off at the foot of the page, by name. */
export function memberSignoff(phase: SeasonPhase, name: string): string {
  switch (phase) {
    case 'christmas-day': return `Merry Christmas, ${name}.`;
    case 'boxing-day': return `Happy Boxing Day, ${name}.`;
    case 'new-years-eve': return `See you in 2027, ${name}.`;
    case 'new-years-day': return `Happy New Year, ${name}!`;
    case 'year-end': case 'new-year': case 'after': return `Wishing you a happy New Year, ${name}.`;
    default: return `Wishing you a wonderful Christmas, ${name}.`;
  }
}

/** When an order was placed, in the customer's own time: "Today, 10:42", "Yesterday, 18:05" or "8 Dec". */
export function orderWhen(iso: string | null | undefined, now: Date = new Date()): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}


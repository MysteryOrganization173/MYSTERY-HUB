// Parse a GHS input without ever multiplying a fractional binary float.
export function pesewas(input: string) {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  const value = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
  return value > 0 && value <= 100000000 ? value : null;
}
const whole = new Intl.NumberFormat('en-GH', { maximumFractionDigits: 0 });
export function money(minor: number | string) {
  if (minor == null || !Number.isSafeInteger(Number(minor))) return '—';
  const n = Math.abs(Number(minor));
  return (
    (Number(minor) < 0 ? '−' : '') +
    'GH₵' +
    whole.format(Math.floor(n / 100)) +
    '.' +
    String(n % 100).padStart(2, '0')
  );
}
export const decimal = (minor: number | string) => money(minor).replace('GH₵', '').replaceAll(',', '');
export const depositFee = (amount: number, method: string, enabled: boolean) =>
  enabled && method === 'mobile_money' ? Math.floor((amount * 2 + 50) / 100) : 0;

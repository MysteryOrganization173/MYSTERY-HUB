export type Page = { source: number; n: number; angle: number; key: number };
export const initial = {
  paper: 'A4',
  direction: 'Auto',
  margin: 'Small',
  fit: 'Fit',
  quality: 'High',
  format: 'JPG',
  dpi: '144',
};
export type Options = typeof initial;
export function layout(w: number, h: number, o: Options) {
  let [width, height] =
    o.paper === 'Original'
      ? [w * 0.75, h * 0.75]
      : o.paper === 'Letter'
        ? [612, 792]
        : o.paper === 'A3'
          ? [842, 1191]
          : [595.28, 841.89];
  if (width > height !== (o.direction === 'Landscape' || (o.direction === 'Auto' && w > h)))
    [width, height] = [height, width];
  const limit = Math.min(1, 14400 / Math.max(width, height));
  width *= limit;
  height *= limit;
  const margin = Math.min(Math.min(width, height) / 4, o.margin === 'None' ? 0 : o.margin === 'Small' ? 14 : 36);
  const ratio = (o.fit === 'Fit' ? Math.min : Math.max)((width - margin * 2) / w, (height - margin * 2) / h);
  return { width, height, margin, w: w * ratio, h: h * ratio };
}
export function groups(raw: string, count: number, mode = 'Ranges') {
  if (mode !== 'Ranges') {
    const step = mode === 'Single pages' ? 1 : Number(raw);
    if (!Number.isInteger(step) || step < 1 || step > count)
      throw new Error('Enter an interval from 1 to ' + count + '.');
    return Array.from({ length: Math.ceil(count / step) }, (_, i) =>
      Array.from({ length: Math.min(step, count - i * step) }, (_, j) => i * step + j),
    );
  }
  const seen = new Set<number>();
  return raw.split(',').map((part) => {
    if (!/^\s*\d+\s*(-\s*\d+\s*)?$/.test(part)) throw new Error('Enter pages like 1, 3-5.');
    const [a, b = a] = part.split('-').map(Number);
    if (a < 1 || b > count || b < a) throw new Error('Use ascending ranges between 1 and ' + count + '.');
    return Array.from({ length: b - a + 1 }, (_, i) => {
      if (seen.has(a + i)) throw new Error('Page ' + (a + i) + ' is repeated.');
      seen.add(a + i);
      return a + i - 1;
    });
  });
}
export function change(pages: Page[], keys: number[], action: string, value = 90) {
  let next = Math.max(...pages.map((p) => p.key));
  return pages.flatMap((p) =>
    !keys.includes(p.key)
      ? [p]
      : action === 'Remove'
        ? []
        : action === 'Duplicate'
          ? [p, { ...p, key: ++next }]
          : [{ ...p, angle: (p.angle + value) % 360 }],
  );
}
export function move(pages: Page[], from: number, to: number) {
  const copy = pages.slice();
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}
export const filename = (name: string) =>
  name
    .replace(/[\x00-\x1f\\/:*?"<>|\u202a-\u202e]/g, '-')
    .trim()
    .replace(/\.(pdf|png|jpe?g|zip)$/i, '')
    .slice(0, 100) || 'Mystery Tools';
export const size = (bytes: number) =>
  bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
export function validate(bytes: Uint8Array, image: boolean) {
  const text = new TextDecoder().decode(bytes);
  if (!bytes.length) throw Error('This file is empty.');
  if (image) {
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
    if (bytes[0] === 137 && text.slice(1, 4) === 'PNG') return 'png';
    if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'webp';
    throw Error('Choose a JPG, PNG or WebP picture.');
  }
  if (!text.startsWith('%PDF-')) throw Error('Choose a valid PDF document.');
  return 'pdf';
}
export const protectedError = 'Protected PDFs are unsupported. Choose an unprotected original.';
export const memoryError = 'This project may exceed device memory. Try smaller pictures or fewer pages.';

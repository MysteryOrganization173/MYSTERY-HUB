import { BUSINESS_CONFIG } from '../config/business.js';
const definitions = [
  {
    id: 'images-to-pdf',
    name: 'Images to PDF',
    group: 'Convert',
    color: '#4597ff',
    summary: 'Turn photos and images into one PDF.',
    title: 'Images to PDF – Convert JPG, PNG and WebP Free',
    aliases:
      'pictures to pdf|turn pictures to pdf|turn pictures into pdf|photos into document|make assignment pdf|combine pictures|jpg to pdf|png to pdf|camera|webp',
    steps:
      'Choose photos or use your phone camera. Put them in reading order and check each page before creating your PDF.',
    question: 'How should I submit photos of an assignment?',
    answer:
      'Choose A4 and Fit to keep all four edges visible. Use Balanced if the submission portal limits file size.',
    related: ['organize-pdf', 'merge-pdf'],
  },
  {
    id: 'merge-pdf',
    name: 'Merge PDF',
    group: 'Organize',
    color: '#ff585e',
    summary: 'Combine multiple PDFs into a single file.',
    title: 'Merge PDF Online Free – Combine PDF Files',
    aliases: 'join documents|combine pdfs|combine certificates|join pdf|merge files|combine documents',
    steps: 'Choose two or more PDFs. Move the covers into reading order. Each document contributes all its pages.',
    question: 'Can I combine certificates on my phone?',
    answer:
      'Yes. Move your cover letter first and put each certificate after it. Keep signed originals for verification.',
    related: ['extract-pdf-pages', 'organize-pdf'],
  },
  {
    id: 'split-pdf',
    name: 'Split PDF',
    group: 'Organize',
    color: '#ff9345',
    summary: 'Divide a PDF into separate documents.',
    title: 'Split PDF Online – Separate Pages or Ranges',
    aliases: 'cut pdf|divide|separate pages|break apart|split documents',
    steps:
      'Select a PDF, then choose single pages, a fixed interval or custom ranges. Check the groups and download separately or together.',
    question: 'How do I save two chapters?',
    answer:
      'Enter a comma between chapter ranges. For example, 1-3, 4-8 creates two PDFs and leaves out pages after page 8.',
    related: ['extract-pdf-pages', 'merge-pdf'],
  },
  {
    id: 'pdf-to-images',
    name: 'PDF to Images',
    group: 'Convert',
    color: '#a87bff',
    summary: 'Save PDF pages as JPG or PNG images.',
    title: 'PDF to JPG and PNG Converter Online',
    aliases:
      'pdf to pictures|turn pdf into pictures|change pdf to picture|pdf to jpg|pdf to png|render pages|pdf to photos',
    steps:
      'Select the pages you need, then pick a format and resolution. Download one picture or a ZIP of several pages.',
    question: 'Which format should I use?',
    answer: 'Choose PNG for crisp diagrams and text. JPG often makes smaller files for pages with photos.',
    related: ['images-to-pdf', 'extract-pdf-pages'],
  },
  {
    id: 'organize-pdf',
    name: 'Organize PDF',
    group: 'Organize',
    color: '#1ec394',
    summary: 'Reorder, duplicate or remove PDF pages.',
    title: 'Organize PDF Pages – Rearrange, Rotate and Delete',
    aliases: 'rearrange|change page order|arrange my documents|reorder|duplicate|organise pdf|sort',
    steps:
      'Move thumbnails using the arrows, or drag them into place. Select pages to copy, rotate or remove before saving.',
    question: 'Can I recover the original order?',
    answer: 'Use Restore original to reset all edits, including duplicates. Undo steps back one change at a time.',
    related: ['rotate-pdf', 'delete-pdf-pages'],
  },
  {
    id: 'rotate-pdf',
    name: 'Rotate PDF',
    group: 'Edit',
    color: '#39b6eb',
    summary: 'Turn individual pages or the entire PDF.',
    title: 'Rotate PDF Pages Online Free',
    aliases: 'turn sideways|turn pdf sideways|flip|upside down|orientation',
    steps: 'Select sideways scans, choose the clockwise angle and apply it. Check the thumbnails before saving.',
    question: 'How do I turn a page left?',
    answer: 'Choose 270° clockwise for a quarter turn to the left. For upside-down scans use 180°.',
    related: ['organize-pdf', 'merge-pdf'],
  },
  {
    id: 'extract-pdf-pages',
    name: 'Extract PDF Pages',
    group: 'Organize',
    color: '#f8b638',
    summary: 'Save selected pages as a new PDF.',
    title: 'Extract PDF Pages Online – Save Selected Pages',
    aliases: 'extract page|keep pages|select pages|copy pages|take out',
    steps:
      'Tap pages or type ranges such as 1, 3-5. Check the highlighted pages and export a single new PDF in document order.',
    question: 'How can I save just one receipt?',
    answer: 'Select only its thumbnail. The new PDF contains that page and your source file stays unchanged.',
    related: ['split-pdf', 'merge-pdf'],
  },
  {
    id: 'delete-pdf-pages',
    name: 'Delete PDF Pages',
    group: 'Edit',
    color: '#fa6087',
    summary: 'Remove unwanted pages from a PDF.',
    title: 'Delete PDF Pages Online – Remove Unwanted Pages',
    aliases: 'remove page|delete pages|erase pages|remove blank pages',
    steps:
      'Select unwanted thumbnails and click Remove selected. Review the remaining pages and undo mistakes before saving.',
    question: 'Does this redact sensitive information?',
    answer:
      'No. This removes whole pages from the reading order. Do not rely on it for secure redaction or metadata removal.',
    related: ['organize-pdf', 'extract-pdf-pages'],
  },
] as const;
export type Id = (typeof definitions)[number]['id'];
export const catalog = definitions
  .map((d) => ({
    ...d,
    path: '/tools/' + d.id,
    input: d.id === 'images-to-pdf' ? 'JPG, PNG, WebP' : 'PDF',
    output: d.id === 'pdf-to-images' ? 'JPG, PNG, ZIP' : d.id === 'split-pdf' ? 'PDF, ZIP' : 'PDF',
    description: d.summary + ' ' + d.steps,
    local: true,
    available: true,
  }))
  .filter((t) => t.available);
export type Tool = (typeof catalog)[number];
export const resolveTool = (path: string) =>
  catalog.find((t) => t.path === path.replace(/(?:\/index\.html|\/)$/, ''));
export const directory = {
  name: 'Mystery Tools',
  path: '/tools',
  title: 'Mystery Tools – Free Online PDF & Productivity Tools | MTools',
  description:
    'Mystery Tools (MTools) by Mystery Hub lets you convert images, merge PDFs and organize pages for free in your browser.',
};
export const origin = 'https://' + BUSINESS_CONFIG.domain;
export function head(t: Tool | typeof directory) {
  return {
    title: t.title + (t === directory ? '' : ' | Mystery Tools'),
    description: t.description,
    url: origin + t.path,
    image: origin + '/tools-mark.png',
    imageAlt: 'Mystery Hub',
    icon: '/tools-mark.png',
  };
}
export function remember(ids: Id[], id: Id, toggle = false) {
  const rest = ids.filter((x) => x !== id);
  return toggle && ids.includes(id) ? rest : [id, ...rest];
}
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/pdfs\b/g, 'pdf');
function similar(a: string, b: string) {
  if (a === b || b.startsWith(a)) return true;
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  for (let i = 0; i < a.length; i++) {
    const cut = (s: string, n: number) => s.slice(0, n) + s.slice(n + 1);
    if (
      cut(a, i) === b ||
      cut(b, i) === a ||
      cut(a, i) === cut(b, i) ||
      a.slice(0, i) + a[i + 1] + a[i] + a.slice(i + 2) === b
    )
      return true;
  }
  return false;
}
export function search(q: string, list = catalog) {
  const phrase = normalize(q);
  if (!phrase || /^(mystery(hub)?tools|mtools|m2s)$/.test(phrase.replaceAll(' ', ''))) return list;
  const terms = phrase
    .split(' ')
    .filter(
      (x) =>
        ![
          'can',
          'i',
          'how',
          'do',
          'please',
          'my',
          'to',
          'into',
          'a',
          'the',
          'free',
          'online',
          'turn',
          'convertor',
        ].includes(x),
    );
  return list
    .map((t) => {
      const phrases = [t.name, t.group, ...t.aliases.split('|')].map(normalize);
      const words = phrases.join(' ').split(' ');
      const score = phrases.includes(phrase)
        ? 10
        : phrases.some((x) => x.includes(phrase))
          ? 5
          : terms.length && terms.every((x) => words.some((y) => similar(x, y)))
            ? 1
            : 0;
      return { t, score };
    })
    .filter((x) => x.score)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.t);
}

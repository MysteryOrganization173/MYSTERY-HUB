import { render, yieldUI, type Inputs, type Output } from './media';
import { memoryError, type Options, type Page } from './model';
import type { Id } from './registry';
function encode(canvas: HTMLCanvasElement, png: boolean, quality = 0.94) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error(memoryError))), png ? 'image/png' : 'image/jpeg', quality),
  );
}
type Progress = (done: number, total: number, label: string) => void;
export async function processFiles(
  id: Id,
  inputs: Inputs,
  sets: Page[][],
  opts: Options,
  signal: AbortSignal,
  progress: Progress,
): Promise<Output[]> {
  const results: Output[] = [];
  const total = sets.reduce((a, b) => a + b.length, 0);
  let done = 0,
    bytes = 0;
  progress(0, total, 'Preparing pages');
  if (id !== 'images-to-pdf' && id !== 'pdf-to-images') {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
      function end(error?: string) {
        worker.terminate();
        signal.removeEventListener('abort', stop);
        if (error) reject(Error(error));
        else resolve(results);
      }
      const stop = () => end('Cancelled');
      signal.addEventListener('abort', stop);
      worker.onerror = () => end('Could not run the PDF worker. Refresh and try again.');
      worker.onmessage = ({ data }) => {
        if (data.error || data.done) return end(data.error);
        if (data.step) progress((done += data.step), total, 'Copying pages');
        if (data.blob)
          results.push({ blob: data.blob, suffix: sets.length > 1 ? '-part-' + (results.length + 1) : '' });
      };
      worker.postMessage({
        files: Object.fromEntries([...inputs].map(([key, s]) => [key, s.file])),
        groups: sets,
      });
    });
  }
  const lib = id === 'images-to-pdf' ? await import('pdf-lib') : null;
  const doc = await lib?.PDFDocument.create();
  const canvas = document.createElement('canvas');
  try {
    for (const page of sets[0]) {
      await yieldUI();
      const source = inputs.get(page.source)!;
      const box = await render(canvas, source, page, opts, signal, false);
      const png = doc ? opts.quality === 'High' && source.kind !== 'jpeg' : opts.format === 'PNG';
      const blob = await encode(
        canvas,
        png,
        opts.quality === 'Small' ? 0.74 : opts.quality === 'Balanced' ? 0.86 : 0.96,
      );
      canvas.width = canvas.height = 0;
      bytes += blob.size;
      if (bytes > 80 * 1024 * 1024) throw Error(memoryError);
      signal.throwIfAborted();
      if (lib && doc && box) {
        const data = await blob.arrayBuffer();
        const image = png ? await doc.embedPng(data) : await doc.embedJpg(data);
        const { width, height, margin, w, h } = box;
        const target = doc.addPage([width, height]);
        target.pushOperators(
          lib.pushGraphicsState(),
          lib.rectangle(margin, margin, width - margin * 2, height - margin * 2),
          lib.clip(),
          lib.endPath(),
        );
        target.drawImage(image, { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
        target.pushOperators(lib.popGraphicsState());
        await image.embed();
      } else results.push({ blob, suffix: total === 1 ? '' : '-page-' + page.n });
      progress(++done, total, 'Rendering pages');
    }
    if (doc) {
      progress(0, 0, 'Saving PDF');
      results.push({ blob: new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' }), suffix: '' });
    }
    return results;
  } finally {
    canvas.width = canvas.height = 0;
  }
}
export const ext = (blob: Blob) =>
  blob.type === 'application/pdf' ? '.pdf' : blob.type === 'image/png' ? '.png' : '.jpg';
export async function pack(items: Output[], name: string, signal: AbortSignal) {
  const { Zip, ZipPassThrough } = await import('fflate');
  const chunks: BlobPart[] = [];
  const zip = new Zip((err, chunk) => {
    if (err) throw err;
    chunks.push(chunk as BlobPart);
  });
  for (const { suffix, blob } of items) {
    signal.throwIfAborted();
    const file = new ZipPassThrough(name + suffix + ext(blob));
    zip.add(file);
    file.push(new Uint8Array(await blob.arrayBuffer()), true);
  }
  zip.end();
  return new Blob(chunks, { type: 'application/zip' });
}

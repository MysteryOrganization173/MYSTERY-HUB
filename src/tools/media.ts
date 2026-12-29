import type { PDFDocumentProxy } from 'pdfjs-dist';
import { layout, memoryError, protectedError, validate, type Options, type Page } from './model';
export type Source = {
  file: File;
  doc?: PDFDocumentProxy;
  width: number;
  height: number;
  count: number;
  kind: string;
};
export type Inputs = Map<number, Source>;
export type Output = { blob: Blob; suffix: string };
export const yieldUI = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
export async function read(file: File, image: boolean, signal: AbortSignal): Promise<Source> {
  const kind = validate(new Uint8Array(await file.slice(0, 16).arrayBuffer()), image);
  if (image) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(Error('Cannot read this picture. Try another file.'));
        img.src = url;
      });
      const width = img.naturalWidth,
        height = img.naturalHeight;
      if (!width || !height || width * height > 40000000 || Math.max(width, height) > 16000)
        throw Error(memoryError);
      return { file, count: 1, width, height, kind };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const base = location.origin + '/pdf-assets/';
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const task = pdf.getDocument({
    data,
    verbosity: 0,
    stopAtErrors: true,
    cMapUrl: base + 'cmaps/',
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
    useWorkerFetch: true,
  });
  const stop = () => {
    void task.destroy();
  };
  signal.addEventListener('abort', stop);
  try {
    const doc = await task.promise;
    if (
      (await doc.getPermissions()) !== null ||
      ((await doc.getMetadata()).info as { EncryptFilterName?: string }).EncryptFilterName
    )
      throw Error(protectedError);
    if (!doc.numPages || doc.numPages > 1500) throw Error(memoryError);
    await doc.getPage(1);
    return { file, doc, count: doc.numPages, width: 0, height: 0, kind };
  } catch (e) {
    stop();
    throw Error(
      e instanceof Error && (e.name === 'PasswordException' || e.message === protectedError)
        ? protectedError
        : e instanceof Error && e.message === memoryError
          ? memoryError
          : 'Cannot open this PDF. Check for damage or try a flattened copy.',
    );
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
export async function render(
  canvas: HTMLCanvasElement,
  s: Source,
  p: Page,
  o: Options,
  signal: AbortSignal,
  thumb = true,
) {
  signal.throwIfAborted();
  if (s.doc) {
    const page = await s.doc.getPage(p.n);
    const rotation = (page.rotate + p.angle) % 360;
    const v = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({
      rotation,
      scale: thumb ? 300 / Math.max(v.width, v.height) : Number(o.dpi) / 72,
    });
    if (
      !(viewport.width > 0 && viewport.height > 0) ||
      viewport.width * viewport.height > 16000000 ||
      Math.max(viewport.width, viewport.height) > 8192
    )
      throw Error('Page too large. Choose a lower resolution.');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    signal.throwIfAborted();
    const task = page.render({ canvas, viewport, annotationMode: 0 });
    const stop = () => task.cancel();
    signal.addEventListener('abort', stop);
    try {
      await task.promise;
    } finally {
      signal.removeEventListener('abort', stop);
      page.cleanup();
    }
    return;
  }
  const swap = p.angle % 180 !== 0;
  const w = swap ? s.height : s.width,
    h = swap ? s.width : s.height;
  const box = layout(w, h, o);
  const scale = thumb
    ? 300 / Math.max(box.width, box.height)
    : Math.min(
        1,
        (o.quality === 'High' ? 6000 : o.quality === 'Balanced' ? 2400 : 1400) / Math.max(w, h),
        Math.sqrt(16000000 / (w * h)),
      );
  const width = thumb ? box.width * scale : w * scale,
    height = thumb ? box.height * scale : h * scale;
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const bmp = await createImageBitmap(s.file, {
    resizeWidth: Math.max(1, Math.round(s.width * (thumb ? Math.min(1, 600 / Math.max(w, h)) : scale))),
    imageOrientation: 'from-image',
  });
  try {
    signal.throwIfAborted();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    if (thumb) {
      ctx.scale(scale, scale);
      ctx.beginPath();
      ctx.rect(
        -box.width / 2 + box.margin,
        -box.height / 2 + box.margin,
        box.width - 2 * box.margin,
        box.height - 2 * box.margin,
      );
      ctx.clip();
    }
    ctx.rotate((p.angle * Math.PI) / 180);
    const dw = thumb ? box.w : width,
      dh = thumb ? box.h : height;
    const [x, y] = swap ? [dh, dw] : [dw, dh];
    ctx.drawImage(bmp, -x / 2, -y / 2, x, y);
  } finally {
    bmp.close();
  }
  return box;
}

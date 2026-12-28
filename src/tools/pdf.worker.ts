import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { memoryError, protectedError, type Page } from './model';
type Job = { files: File[]; groups: Page[][] };
self.onmessage = async ({ data: { files, groups } }: MessageEvent<Job>) => {
  const inputs = new Map<number, PDFDocument>();
  let total = 0;
  try {
    for (const pages of groups) {
      const out = await PDFDocument.create();
      for (let i = 0; i < pages.length;) {
        const { source } = pages[i];
        let doc = inputs.get(source);
        if (!doc) {
          doc = await PDFDocument.load(await files[source].arrayBuffer(), {
            throwOnInvalidObject: true,
            updateMetadata: false,
          });
          inputs.set(source, doc);
        }
        // Batch distinct pages to share resources. Repeated pages need independent page dictionaries.
        const batch: Page[] = [];
        const used = new Set<number>();
        while (i < pages.length && pages[i].source === source && !used.has(pages[i].n)) {
          used.add(pages[i].n);
          batch.push(pages[i++]);
        }
        const copies = await out.copyPages(
          doc,
          batch.map((p) => p.n - 1),
        );
        copies.forEach((page, j) => {
          page.node.delete(PDFName.of('AA'));
          page.node.delete(PDFName.of('Annots'));
          page.setRotation(degrees((page.getRotation().angle + batch[j].angle) % 360));
          out.addPage(page);
        });
        self.postMessage({ step: batch.length });
      }
      const bytes = await out.save();
      total += bytes.length;
      if (total > 100 * 1024 * 1024) throw Error(memoryError);
      self.postMessage({ blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }) });
    }
    self.postMessage({ done: true });
  } catch (e) {
    self.postMessage({
      error: String(e).includes('encrypted')
        ? protectedError
        : e instanceof Error && e.message === memoryError
          ? memoryError
          : 'Could not copy these pages. Try a standard, flattened PDF.',
    });
  }
};

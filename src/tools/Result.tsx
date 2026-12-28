import { useState, useEffect } from 'react';
import { Download, Share2, CheckCircle2 } from 'lucide-react';
import { filename, size, initial } from './model';
import { pack, ext } from './export';
import { Preview } from './Preview';
import { read, type Source, type Output } from './media';
import { catalog, type Tool } from './registry';
export type Send = (path: string, file: File) => void;
function useUrl(blob: Blob) {
  const [url, set] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return url;
}
function PDFPreview({ blob }: { blob: Blob }) {
  const [source, set] = useState<Source>();
  const [index, page] = useState(1);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let doc: Source | undefined;
    read(new File([blob], 'preview.pdf'), false, controller.signal)
      .then((s) => {
        if (controller.signal.aborted) {
          void s.doc?.loadingTask.destroy();
          return;
        }
        doc = s;
        set(s);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => {
      controller.abort();
      void doc?.doc?.loadingTask.destroy();
    };
  }, [blob]);
  if (!source)
    return (
      <p role="status">
        {failed ? 'Preview unavailable. Open the file to check the result.' : 'Preparing preview…'}
      </p>
    );
  return (
    <div className="mt-proof">
      <Preview source={source} page={{ key: index, n: index, angle: 0, source: 0 }} options={initial} />
      <div className="mt-controls">
        <button disabled={index === 1} onClick={() => page(index - 1)}>
          Previous
        </button>
        {index} / {source.count}
        <button disabled={index === source.count} onClick={() => page(index + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}
function Item({ output, name, single }: { output: Output; name: string; single: boolean }) {
  const { blob } = output;
  const url = useUrl(blob);
  const full = name + output.suffix + ext(blob);
  if (!url) return <p role="status">Preparing download…</p>;
  return (
    <div className="mt-result">
      <div className="mt-row">
        <a href={url} target="_blank" rel="noopener">
          {full} ↗
        </a>
        <span>{size(blob.size)}</span>
        <a className="mt-primary" download={full} href={url}>
          <Download />
          Download
        </a>
      </div>
      {single &&
        (blob.type === 'application/pdf' ? <PDFPreview blob={blob} /> : <img src={url} alt="Export preview" />)}
    </div>
  );
}
export function Result({
  items,
  name,
  rename,
  edit,
  reset,
  send,
  tool,
}: {
  items: Output[];
  name: string;
  rename: (v: string) => void;
  edit: () => void;
  reset: () => void;
  send: Send;
  tool: Tool;
}) {
  const clean = filename(name);
  const single = items.length === 1;
  const [message, set] = useState('');
  const [job, start] = useState<AbortController>();
  useEffect(() => () => job?.abort(), [job]);
  const blob = items[0].blob;
  const file = new File([blob], clean + ext(blob), { type: blob.type });
  async function zip() {
    const task = new AbortController();
    start(task);
    try {
      const archive = await pack(items, clean, task.signal);
      if (task.signal.aborted) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(archive);
      a.download = clean + '.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      if (!task.signal.aborted) set('Could not create ZIP. Download the files separately.');
    } finally {
      start(undefined);
    }
  }
  return (
    <section className="mt-panel">
      <h2>
        <CheckCircle2 /> {single ? 'Your file is ready' : items.length + ' files ready'}
      </h2>
      <label>
        Output name
        <input value={name} onChange={(e) => rename(e.target.value)} />
      </label>
      <div className="mt-controls">
        {!single &&
          (job ? (
            <button onClick={() => job.abort()}>Cancel ZIP</button>
          ) : (
            <button className="mt-primary" onClick={zip}>
              Download all as ZIP
            </button>
          ))}
        {single && navigator.canShare?.({ files: [file] }) && (
          <button
            onClick={() =>
              navigator.share({ files: [file] }).catch(() => set('Sharing cancelled or unavailable.'))
            }
          >
            <Share2 />
            Share
          </button>
        )}
        <button onClick={edit}>Edit again</button>
        <button onClick={reset}>Start another project</button>
      </div>
      <p role="status">{message}</p>
      {items.map((item, i) => (
        <Item key={i} output={item} name={clean} single={single} />
      ))}
      {single && (
        <div className="mt-controls">
          Continue in{' '}
          {catalog
            .filter(
              (t) =>
                t.id !== tool.id &&
                (blob.type === 'application/pdf' ? t.input === 'PDF' : t.id === 'images-to-pdf'),
            )
            .map((t) => (
              <button key={t.id} onClick={() => send(t.path, file)}>
                {t.name}
              </button>
            ))}
        </div>
      )}
    </section>
  );
}

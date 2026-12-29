import { useState, useEffect, useRef } from 'react';
import { Upload, Camera, RotateCw, ArrowLeft, ArrowRight, X, Undo2, Redo2, Plus } from 'lucide-react';
import { Art } from './Art';
import { catalog, type Tool } from './registry';
import { change, groups, initial, memoryError, move, size, type Page, type Options } from './model';
import { read, type Inputs, type Output } from './media';
import { processFiles } from './export';
import { Preview } from './Preview';
import { Result, type Send } from './Result';
const settings = {
  paper: ['A4', 'A3', 'Letter', 'Original'],
  direction: ['Auto', 'Portrait', 'Landscape'],
  margin: ['None', 'Small', 'Standard'],
  fit: ['Fit', 'Fill'],
  quality: ['High', 'Balanced', 'Small'],
  format: ['JPG', 'PNG'],
  dpi: ['72', '144', '216'],
};
const labels = {
  paper: 'Paper size',
  direction: 'Orientation',
  margin: 'Margins',
  fit: 'Image placement',
  quality: 'Quality',
  format: 'Image format',
  dpi: 'Resolution (DPI)',
};
function Settings({ image, options, update }: { image: boolean; options: Options; update: (o: Options) => void }) {
  return (
    <>
      {(Object.keys(settings) as (keyof Options)[])
        .filter((k) => image !== ['format', 'dpi'].includes(k))
        .map((k) => (
          <label key={k}>
            {labels[k]}
            <select value={options[k]} onChange={(e) => update({ ...options, [k]: e.target.value })}>
              {settings[k].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
      {image && (
        <small>
          {options.fit === 'Fill' ? 'Fill crops edges as shown. ' : ''}Images are placed on white. High re-encodes
          at up to 16 MP. Original uses 96 pixels per inch.
        </small>
      )}
    </>
  );
}
export default function Workspace({
  tool,
  file,
  send,
  consumed,
}: {
  tool: Tool;
  file?: File;
  send: Send;
  consumed: () => void;
}) {
  const id = tool.id,
    image = id === 'images-to-pdf',
    merge = id === 'merge-pdf',
    pictures = id === 'pdf-to-images',
    split = id === 'split-pdf',
    organize = id === 'organize-pdf',
    extract = id === 'extract-pdf-pages',
    rotate = id === 'rotate-pdf',
    del = id === 'delete-pdf-pages';
  const multiple = image || merge,
    sortable = multiple || organize;
  const [pages, setPages] = useState<Page[]>([]),
    [selected, select] = useState<number[]>([]);
  const inputs = useRef<Inputs>(new Map()),
    original = useRef<Page[]>([]),
    past = useRef<Page[][]>([]),
    future = useRef<Page[][]>([]);
  const [opts, options] = useState(initial),
    [name, rename] = useState<string>(tool.name);
  const [range, typeRange] = useState(''),
    [mode, setMode] = useState('Single pages'),
    [angle, setAngle] = useState(90);
  const [error, report] = useState(''),
    [items, result] = useState<Output[]>([]);
  const [progress, show] = useState<{ label: string; done: number; total: number }>();
  const job = useRef<AbortController | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null);
  const drag = useRef(-1);
  function clear() {
    job.current?.abort();
    job.current = undefined;
    inputs.current.forEach((s) => {
      void s.doc?.loadingTask.destroy();
    });
    inputs.current.clear();
    past.current = [];
    future.current = [];
    original.current = [];
  }
  function reset() {
    clear();
    setPages([]);
    select([]);
    typeRange('');
    report('');
    result([]);
    options(initial);
    rename(tool.name);
    setMode('Single pages');
  }
  useEffect(() => {
    if (file) {
      void add([file]);
      consumed();
    }
    return clear;
  }, []);
  function edit(next: Page[]) {
    if (!next.length) {
      report('Keep at least one item, or use Clear project.');
      return;
    }
    if (next.length > 1500) {
      report(memoryError);
      return;
    }
    past.current = [...past.current.slice(-29), pages];
    future.current = [];
    apply(next);
  }
  function apply(next: Page[]) {
    setPages(next);
    select([]);
    report('');
    typeRange('');
  }
  async function add(files: File[]) {
    if (!files.length || job.current || (!multiple && pages.length)) return;
    const controller = (job.current = new AbortController());
    const next = pages.slice(),
      failures: string[] = [];
    let bytes = [...inputs.current.values()].reduce((a, s) => a + s.file.size, 0);
    try {
      for (const [i, f] of (multiple ? files : files.slice(0, 1)).entries()) {
        show({ label: 'Checking files', done: i, total: multiple ? files.length : 1 });
        try {
          if (bytes + f.size > 64 * 1024 * 1024 || inputs.current.size >= (merge ? 16 : 200))
            throw Error(memoryError + ' Clear the project to release undo history.');
          const s = await read(f, image, controller.signal);
          if (controller.signal.aborted) {
            void s.doc?.loadingTask.destroy();
            break;
          }
          if (next.length + (merge ? 1 : s.count) > 1500) {
            void s.doc?.loadingTask.destroy();
            throw Error(memoryError);
          }
          bytes += f.size;
          const source = Math.max(-1, ...inputs.current.keys()) + 1;
          inputs.current.set(source, s);
          const added = Array.from({ length: merge ? 1 : s.count }, (_, j) => ({
            source,
            n: j + 1,
            key: multiple ? source : j,
            angle: 0,
          }));
          if (!multiple) original.current.push(...added);
          next.push(...added);
        } catch (e) {
          if (!controller.signal.aborted)
            failures.push('File ' + (i + 1) + ': ' + (e instanceof Error ? e.message : 'Unsupported file.'));
        }
        if (controller.signal.aborted) break;
      }
      if (job.current !== controller) return;
      if (next.length > pages.length) {
        // Adding files ends undo history. Release documents removed before this addition.
        const keep = new Set(next.map((p) => p.source));
        for (const [key, s] of inputs.current) {
          if (!keep.has(key)) {
            void s.doc?.loadingTask.destroy();
            inputs.current.delete(key);
          }
        }
        setPages(next);
        past.current = [];
        future.current = [];
        select([]);
        if (pictures) select(next.map((p) => p.key));
      }
      report(failures.slice(0, 3).join(' ') + (controller.signal.aborted ? ' Cancelled.' : ''));
    } finally {
      if (job.current === controller) {
        show(undefined);
        job.current = undefined;
      }
    }
  }
  const chosen = pages.filter((p) => selected.includes(p.key));
  let chunks: number[][] = [],
    rangeIssue = '';
  if (split && pages.length) {
    try {
      chunks = groups(range, pages.length, mode);
    } catch (e) {
      rangeIssue = (e as Error).message;
    }
  }
  async function run(only = false) {
    if (job.current) return;
    if (merge && pages.length < 2) return report('Add another PDF to merge.');
    if (rangeIssue) return report(rangeIssue);
    const pick = only || pictures || extract;
    if ((extract || pictures) && range && !chosen.length) return report('Apply your ranges before exporting.');
    if (pick && !chosen.length) return report('Choose at least one page first.');
    if (del && chosen.length) return report('Remove selected pages or clear the selection before saving.');
    const sets = merge
      ? [
          pages.flatMap((p) =>
            Array.from({ length: inputs.current.get(p.source)!.count }, (_, i) => ({ ...p, n: i + 1 })),
          ),
        ]
      : split
        ? chunks.map((c) => c.map((i) => pages[i]))
        : [pick ? chosen : pages];
    if (sets.flat().length > 1500) return report(memoryError);
    const controller = (job.current = new AbortController());
    report('');
    window.scrollTo(0, 0);
    try {
      const outputs = await processFiles(id, inputs.current, sets, opts, controller.signal, (done, total, label) =>
        show({ label, done, total }),
      );
      controller.signal.throwIfAborted();
      result(outputs);
      window.scrollTo(0, 0);
    } catch (e) {
      report(
        controller.signal.aborted
          ? 'Export cancelled. Your edits are safe.'
          : e instanceof Error && e.name === 'Error'
            ? e.message
            : 'Export failed. Try a smaller file or a lower resolution.',
      );
    } finally {
      show(undefined);
      job.current = undefined;
    }
  }
  const remove = (keys: number[]) => edit(change(pages, keys, 'Remove'));
  const turn = (keys: number[]) => edit(change(pages, keys, 'Rotate', angle));
  const pickFiles = (
    <>
      <input
        hidden
        ref={picker}
        type="file"
        aria-label="Choose files"
        multiple={multiple}
        accept={image ? 'image/jpeg,image/png,image/webp' : '.pdf,application/pdf'}
        onChange={(e) => {
          void add(Array.from(e.target.files || []));
          e.target.value = '';
        }}
      />
      {image && (
        <>
          <input
            hidden
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              void add(Array.from(e.target.files || []));
              e.target.value = '';
            }}
          />
          <button onClick={() => camera.current?.click()}>
            <Camera />
            Camera
          </button>
        </>
      )}
    </>
  );
  useEffect(() => {
    if (error) document.querySelector('.mt-error')?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  return (
    <section
      className="mt-work"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!items.length) void add(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="mt-title">
        <Art tool={tool} />
        <div>
          <h1>{tool.name}</h1>
          <p>{tool.summary}</p>
        </div>
      </div>
      {error && (
        <p className="mt-error" role="alert">
          {error}
        </p>
      )}
      {progress ? (
        <section className="mt-panel" role="status">
          <h2>
            {progress.label} {progress.total > 0 && progress.done + ' / ' + progress.total}
          </h2>
          <progress
            aria-label={progress.label}
            value={progress.total ? progress.done : undefined}
            max={progress.total || 1}
          />
          <button onClick={() => job.current?.abort()}>Cancel</button>
        </section>
      ) : items.length ? (
        <Result {...{ items, name, rename, send, tool, reset }} edit={() => result([])} />
      ) : !pages.length ? (
        <>
          <section className="mt-drop">
            <div className="mt-controls">
              <button className="mt-primary" onClick={() => picker.current?.click()}>
                <Upload />
                Choose {image ? 'images' : merge ? 'PDFs' : 'PDF'}
              </button>
              {pickFiles}
            </div>
            <p>or drop {tool.input} here</p>
            <small>Processed on your device · No account needed</small>
          </section>
          <div className="mt-guide">
            <div>
              <h2>How to use {tool.name}</h2>
              <p>{tool.steps}</p>
              <h3>{tool.question}</h3>
              <p>{tool.answer}</p>
            </div>
            <div>
              <h2>Related tools</h2>
              {catalog
                .filter((t) => tool.related.some((id) => id === t.id))
                .map((t) => (
                  <a key={t.id} href={t.path}>
                    {t.name} ↗
                  </a>
                ))}
            </div>
          </div>
        </>
      ) : (
        <div className="mt-editor">
          <div>
            <div className="mt-controls">
              {multiple && (
                <>
                  <button onClick={() => picker.current?.click()}>
                    <Plus />
                    Add {image ? 'images' : 'PDFs'}
                  </button>
                  {pickFiles}
                </>
              )}
              {!merge && !split && (
                <>
                  <button
                    onClick={() => {
                      typeRange('');
                      select(pages.map((p) => p.key));
                    }}
                  >
                    Select all
                  </button>
                  <button
                    onClick={() => {
                      typeRange('');
                      select([]);
                    }}
                  >
                    Deselect
                  </button>
                  <small aria-live="polite">{selected.length} selected</small>
                </>
              )}
              {(sortable || del || rotate) && (
                <>
                  <button
                    aria-label="Undo"
                    disabled={!past.current.length}
                    onClick={() => {
                      future.current.push(pages);
                      apply(past.current.pop()!);
                    }}
                  >
                    <Undo2 />
                  </button>
                  <button
                    aria-label="Redo"
                    disabled={!future.current.length}
                    onClick={() => {
                      past.current.push(pages);
                      apply(future.current.pop()!);
                    }}
                  >
                    <Redo2 />
                  </button>
                </>
              )}
            </div>
            {pages.length > 1 && (
              <p className="mt-swipe">
                Swipe to see all {pages.length} {merge ? 'files' : image ? 'images' : 'pages'}
              </p>
            )}
            <div className="mt-pages">
              {pages.map((p, i) => {
                const s = inputs.current.get(p.source)!;
                const label = multiple ? s.file.name : 'Page ' + p.n;
                const checked = selected.includes(p.key);
                return (
                  <div
                    key={p.key}
                    className="mt-tile"
                    draggable={sortable}
                    onDragStart={(e) => {
                      drag.current = i;
                      e.dataTransfer.setData('text/plain', String(i));
                    }}
                    onDragEnd={() => (drag.current = -1)}
                    onDrop={(e) => {
                      if (sortable && drag.current >= 0) {
                        e.preventDefault();
                        e.stopPropagation();
                        edit(move(pages, drag.current, i));
                        drag.current = -1;
                      }
                    }}
                  >
                    <button
                      className="mt-paper"
                      aria-pressed={merge || split ? undefined : checked}
                      disabled={merge || split}
                      onClick={() => {
                        typeRange('');
                        select(checked ? selected.filter((k) => k !== p.key) : [...selected, p.key]);
                      }}
                    >
                      <Preview source={s} page={p} options={opts} />
                      <span>
                        {checked && <span aria-hidden="true">✓ </span>}
                        {label}
                      </span>
                      {multiple && (
                        <small>
                          {merge ? s.count + ' pages · ' : ''}
                          {size(s.file.size)}
                        </small>
                      )}
                    </button>
                    <div className="mt-controls">
                      {sortable && (
                        <>
                          <button
                            aria-label={'Move earlier ' + label}
                            disabled={!i}
                            onClick={() => edit(move(pages, i, i - 1))}
                          >
                            <ArrowLeft />
                          </button>
                          <button
                            aria-label={'Move later ' + label}
                            disabled={i === pages.length - 1}
                            onClick={() => edit(move(pages, i, i + 1))}
                          >
                            <ArrowRight />
                          </button>
                        </>
                      )}
                      {(image || organize || rotate) && (
                        <button aria-label={'Rotate ' + label} onClick={() => turn([p.key])}>
                          <RotateCw />
                        </button>
                      )}
                      {(sortable || del) && (
                        <button aria-label={'Remove ' + label} onClick={() => remove([p.key])}>
                          <X />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <aside className="mt-panel">
            <h2>
              {pages.length} {image ? 'images' : merge ? 'documents' : 'pages'}
            </h2>
            {(image || pictures) && <Settings {...{ image, options: opts, update: options }} />}
            {(extract || pictures || split) && (
              <>
                {split && (
                  <label>
                    Split by
                    <select
                      value={mode}
                      onChange={(e) => {
                        setMode(e.target.value);
                        typeRange('');
                      }}
                    >
                      {['Single pages', 'Ranges', 'Every N pages'].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                )}
                {(!split || mode !== 'Single pages') && (
                  <label>
                    {split && mode === 'Every N pages' ? 'Pages per file' : 'Page ranges'}
                    <input
                      maxLength={5000}
                      value={range}
                      placeholder={split && mode === 'Every N pages' ? '2' : '1, 3-5'}
                      onChange={(e) => {
                        typeRange(e.target.value);
                        report('');
                        if (!split) select([]);
                      }}
                    />
                  </label>
                )}
                {split ? (
                  <small aria-live="polite">
                    {rangeIssue ||
                      chunks.length +
                        ' files · ' +
                        chunks
                          .map((c) => (c.length === 1 ? c[0] + 1 : c[0] + 1 + '–' + (c.at(-1)! + 1)))
                          .join(' / ')}
                  </small>
                ) : (
                  <button
                    onClick={() => {
                      try {
                        select(
                          groups(range, pages.length)
                            .flat()
                            .map((i) => pages[i].key),
                        );
                        report('');
                      } catch (e) {
                        report((e as Error).message);
                      }
                    }}
                  >
                    Apply ranges
                  </button>
                )}
              </>
            )}
            {(rotate || organize || image) && (
              <>
                <label>
                  Clockwise rotation
                  <select value={angle} onChange={(e) => setAngle(+e.target.value)}>
                    {[90, 180, 270].map((a) => (
                      <option value={a} key={a}>
                        {a}°
                      </option>
                    ))}
                  </select>
                </label>
                <div className="mt-controls">
                  <button onClick={() => turn(pages.map((p) => p.key))}>Rotate all</button>
                  <button disabled={!chosen.length} onClick={() => turn(selected)}>
                    Rotate selected
                  </button>
                </div>
              </>
            )}
            {organize && (
              <div className="mt-controls">
                <button onClick={() => edit([...pages].reverse())}>Reverse</button>
                <button disabled={!chosen.length} onClick={() => edit(change(pages, selected, 'Duplicate'))}>
                  Duplicate
                </button>
                <button onClick={() => edit(original.current.slice())}>Restore original</button>
                <button disabled={!chosen.length} onClick={() => run(true)}>
                  Extract selected
                </button>
              </div>
            )}
            {(organize || del || image) && (
              <button disabled={!chosen.length} onClick={() => remove(selected)}>
                Remove selected
              </button>
            )}
            <label>
              Output name
              <input value={name} onChange={(e) => rename(e.target.value)} />
            </label>
            {!image && (
              <small>
                Use standard, flattened PDFs. Exports omit annotations and may lose forms, signatures, links and
                bookmarks. Keep your original.
              </small>
            )}
            <button className="mt-primary" onClick={() => run()}>
              {image
                ? 'Create PDF'
                : pictures
                  ? 'Export images'
                  : merge || split
                    ? tool.name
                    : extract
                      ? 'Extract pages'
                      : 'Save PDF'}
            </button>
            <button
              onClick={() => {
                if (confirm('Clear all files and edits from this project?')) reset();
              }}
            >
              Clear project
            </button>
          </aside>
        </div>
      )}
    </section>
  );
}

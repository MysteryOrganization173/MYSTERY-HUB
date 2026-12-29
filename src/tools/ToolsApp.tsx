import { useEffect, useState, useRef, lazy, Suspense } from 'react';
import {
  LayoutGrid,
  History,
  Star,
  Sun,
  Moon,
  Monitor,
  ArrowUpRight,
  Search,
  List,
  X,
  ShieldCheck,
  ArrowLeft,
  Grid2x2,
  ArrowRightLeft,
  Layers,
  PenLine,
} from 'lucide-react';
import { Art, Flight } from './Art';
import { catalog, head, directory, remember, resolveTool, search, type Id, type Tool } from './registry';
import './tools.css';
const Workspace = lazy(() => import('./Workspace'));
function read(key: string) {
  try {
    return localStorage.getItem('mt:' + key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem('mt:' + key, value);
  } catch {
    /* available in memory */
  }
}
function saved(key: string): Id[] {
  return (read(key) || '').split(',').filter((id): id is Id => catalog.some((t) => t.id === id));
}
const tabs = ['All tools', 'Recent', 'Favourites'];
const themes = ['Dark', 'Light', 'System'];
function Directory({ view, favs, toggle }: { view: number; favs: Id[]; toggle: (id: Id) => void }) {
  const [q, set] = useState(''),
    [category, filter] = useState('All tools'),
    [list, showList] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement !== field.current) {
        e.preventDefault();
        field.current?.focus();
      }
    };
    addEventListener('keydown', shortcut);
    return () => removeEventListener('keydown', shortcut);
  }, []);
  const pool =
    view === 0
      ? catalog
      : (view === 1 ? saved('recent') : favs).flatMap((id) => catalog.filter((t) => t.id === id));
  const hits = search(
    q,
    pool.filter((t) => category === 'All tools' || t.group === category),
  );
  return (
    <>
      <section className="mt-hero">
        <Flight />
        <h1>
          {view ? (
            tabs[view]
          ) : (
            <>
              What do you need to <span>do?</span>
            </>
          )}
        </h1>
        <p>{view ? 'Saved on this device.' : 'Free PDF tools by Mystery Hub. No sign-up, no uploads.'}</p>
        <div className="mt-search">
          <Search />
          <input
            type="search"
            ref={field}
            aria-label="Search tools"
            value={q}
            placeholder="Try “turn pictures into PDF”"
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') set('');
              if (e.key === 'Enter' && hits.length) location.assign(hits[0].path);
            }}
          />
          {q ? (
            <button
              aria-label="Clear search"
              onClick={() => {
                set('');
                field.current?.focus();
              }}
            >
              <X />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>
      </section>
      <div className="mt-row mt-filters">
        <div role="group" aria-label="Categories">
          {['All tools', ...new Set(catalog.map((t) => t.group))].map((g, i) => {
            const Icon = [Grid2x2, ArrowRightLeft, Layers, PenLine][i];
            return (
              <button key={g} aria-pressed={category === g} onClick={() => filter(g)}>
                <Icon />
                {g}
              </button>
            );
          })}
        </div>
        <div className="mt-view">
          <button aria-label="Grid view" aria-pressed={!list} onClick={() => showList(false)}>
            <LayoutGrid />
          </button>
          <button aria-label="List view" aria-pressed={list} onClick={() => showList(true)}>
            <List />
          </button>
        </div>
      </div>
      <div role="status" className="sr-only">
        {hits.length} tools
      </div>
      <div className={'mt-cards' + (list ? ' mt-list' : '')}>
        {hits.map((t) => (
          <article key={t.id}>
            <a href={t.path}>
              <Art tool={t} />
              <div>
                <h2>{t.name}</h2>
                <p>{t.summary}</p>
              </div>
            </a>
            <button
              aria-label={'Favourite ' + t.name}
              aria-pressed={favs.includes(t.id)}
              onClick={() => toggle(t.id)}
            >
              <Star fill={favs.includes(t.id) ? 'currentColor' : 'none'} />
            </button>
          </article>
        ))}
      </div>
      {!hits.length && (
        <section className="mt-empty">
          <h2>{!pool.length ? (view === 1 ? 'No recent tools yet' : 'No favourites yet') : 'No tools found'}</h2>
          <p>
            {!pool.length
              ? view === 1
                ? 'Open a tool to see it here.'
                : 'Use the star on a tool to save it here.'
              : 'Try a different phrase or category.'}
          </p>
          <a href="/tools">Browse all tools</a>
        </section>
      )}
    </>
  );
}
export function ToolsApp() {
  const [route, navigate] = useState({ path: location.pathname, file: undefined as File | undefined });
  const [hash, tab] = useState(location.hash);
  const view = hash === '#recent' ? 1 : hash === '#favourites' ? 2 : 0;
  const [favs, setFavs] = useState(() => saved('favs'));
  const [theme, choose] = useState(() => Math.max(0, themes.indexOf(read('theme') || '')));
  const tool = resolveTool(route.path);
  const home = /^\/tools(?:\/index\.html|\/)?$/.test(route.path);
  useEffect(() => {
    const update = () => {
      tab(location.hash);
      navigate((prev) => (prev.path === location.pathname ? prev : { path: location.pathname, file: undefined }));
    };
    addEventListener('popstate', update);
    addEventListener('hashchange', update);
    return () => {
      removeEventListener('popstate', update);
      removeEventListener('hashchange', update);
    };
  }, []);
  useEffect(() => {
    if (tool) write('recent', remember(saved('recent'), tool.id).join(','));
    const h = head(tool || directory);
    document.title = h.title;
    const schema = document.querySelector('#mt-schema');
    // Do not describe the previous page after an in-memory handoff.
    if (schema && !schema.textContent?.includes('"url":"' + h.url + '"')) schema.remove();
    document.querySelector<HTMLLinkElement>('link[rel=canonical]')?.setAttribute('href', h.url);
    for (const [key, value] of Object.entries({
      description: h.description,
      'og:title': h.title,
      'og:url': h.url,
      'og:description': h.description,
      'twitter:title': h.title,
      'twitter:description': h.description,
    })) {
      document.querySelector(`meta[name="${key}"],meta[property="${key}"]`)?.setAttribute('content', value);
    }
    if (!tool && !home) document.head.insertAdjacentHTML('beforeend', '<meta name="robots" content="noindex">');
  }, [tool, home]);
  const Theme = [Sun, Monitor, Moon][theme];
  return (
    <div className="mt-app" data-theme={themes[theme]}>
      <header>
        <div className="mt-wrap mt-row">
          <a className="mt-logo" href="/tools" aria-label="Mystery Tools by Mystery Hub">
            <img src="/tools-mark.png" alt="M" />
            <div>
              Tools<small>by Mystery Hub</small>
            </div>
          </a>
          <nav aria-label="Mystery Tools">
            {tabs.map((label, i) => {
              const Icon = [LayoutGrid, History, Star][i];
              return (
                <a
                  key={label}
                  href={['/tools', '/tools#recent', '/tools#favourites'][i]}
                  aria-current={!tool && view === i ? 'page' : undefined}
                >
                  <Icon />
                  {label}
                </a>
              );
            })}
          </nav>
          <div className="mt-actions">
            <button
              aria-label={'Theme: ' + themes[theme] + '. Switch to ' + themes[(theme + 1) % 3]}
              title={'Theme: ' + themes[theme]}
              onClick={() => {
                choose((theme + 1) % 3);
                write('theme', themes[(theme + 1) % 3]);
              }}
            >
              <Theme />
            </button>
            <a href="/">
              Mystery Hub <ArrowUpRight />
            </a>
          </div>
        </div>
      </header>
      <main className="mt-wrap">
        {home ? (
          <Directory
            key={view}
            view={view}
            favs={favs}
            toggle={(id) => {
              const next = remember(favs, id, true);
              setFavs(next);
              write('favs', next.join(','));
            }}
          />
        ) : tool ? (
          <>
            <a className="mt-back" href="/tools">
              <ArrowLeft />
              All tools
            </a>
            <Suspense fallback={<p role="status">Opening tool…</p>}>
              <Workspace
                key={tool.id}
                tool={tool}
                file={route.file}
                consumed={() => navigate({ path: route.path, file: undefined })}
                send={(path, file) => {
                  history.pushState(null, '', path);
                  navigate({ path, file });
                  window.scrollTo(0, 0);
                }}
              />
            </Suspense>
          </>
        ) : (
          <h1>Tool unavailable</h1>
        )}
      </main>
      <footer>
        <div className="mt-wrap mt-row">
          <span>
            <ShieldCheck />
            Files stay on your device
          </span>
          <span>Mystery Tools · MTools</span>
          <a href="/help">
            Help & support <ArrowUpRight />
          </a>
        </div>
      </footer>
    </div>
  );
}

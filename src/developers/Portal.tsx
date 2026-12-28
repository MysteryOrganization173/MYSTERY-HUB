import { lazy, Suspense, useEffect, useState, useRef } from 'react';
import { ArrowRight, ArrowLeft, ArrowUpRight, Menu, X, Search, Terminal } from 'lucide-react';
import { BrandLogo } from '../components/common/BrandLogo';
import { base, guide, reference, sandbox } from './routes';
import { articles, families, type Article } from './content';
import { Home, Pricing, Product } from './Showcase';
import { useFullOperations } from '../context/OperatingMode';
import { useWebsitePresentation } from '../context/WebsitePresentation';
import { product, pricing, start, pageNames } from './routes';
import { ops, endpoint, errors } from './contracts';
import { samples } from './snippets';
import { Code, Lab } from './Example';
import './portal.css';

import { workspace, testGuide } from './routes';
import { TestGuide, ErrorGuide } from './TestGuide';
const Workspace = lazy(() => import('./Console').then((m) => ({ default: m.Console })));
const path = location.pathname.replace(/\/$/, '');
const familyUrl = (slug: string) => base + '/apis/' + slug;
const article = articles.find((a) => a.url === path);
const family = families.find((f) => familyUrl(f.slug) === path);
const directory = base + '#apis';
const links = [
  ['Overview', base],
  ['Documentation', guide],
  ['Data Bundles API', product],
  ['API reference', reference],
  ['Pricing', pricing],
  ['Sandbox', sandbox],
  ['Get started', start],
];
const anchor = (title: string) => title.toLowerCase().replaceAll(' ', '-');

function SearchDocs() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, set] = useState('');
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        dialog.current?.showModal();
        dialog.current?.querySelector('input')?.focus();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const results = articles
    .flatMap((a) =>
      [[a.title, a.intro], ...a.sections].map(([name, body], index) => ({
        name,
        body,
        page: a.title,
        url: a.url + (index ? '#' + anchor(name) : ''),
        index,
      })),
    )
    .concat(
      errors.map(([status, code, body]) => ({
        name: status + ' · ' + code,
        body,
        page: 'Error reference',
        url: guide + '/errors#' + code,
        index: 0,
      })),
      ops.map(([route, body], key) => ({
        name: endpoint(key).method + ' /' + route,
        body,
        page: 'API reference',
        url: reference + '#' + key,
        index: 0,
      })),
      [
        {
          name: 'Pricing',
          body: 'MTN standard 1 GB preview and volume pricing',
          page: 'Pricing',
          url: pricing,
          index: 0,
        },
        {
          name: 'Data Bundles API',
          body: 'Explore a simulated purchase',
          page: 'Product',
          url: product,
          index: 0,
        },
      ],
    )
    .filter((r) =>
      term.trim()
        ? term
            .toLowerCase()
            .trim()
            .split(/\s+/)
            .every((word) => (r.name + ' ' + r.body + ' ' + r.page).toLowerCase().includes(word))
        : !r.index,
    );
  return (
    <>
      <button
        className="find"
        aria-label="Search docs"
        onClick={() => {
          dialog.current?.showModal();
          dialog.current?.querySelector('input')?.focus();
        }}
      >
        <Search />
        <span>Search docs</span>
      </button>
      <dialog ref={dialog} aria-label="Search documentation" onClose={() => set('')}>
        <div>
          <Search />
          <input
            autoFocus
            type="search"
            aria-label="Search documentation"
            placeholder="Search documentation"
            value={term}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results.length) {
                dialog.current?.close();
                location.href = results[0].url;
              }
            }}
          />
          <button aria-label="Close search" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        {results.map((r) => (
          <a key={r.url} href={r.url} onClick={() => dialog.current?.close()}>
            {r.name}
            <small>{r.index ? r.page : r.body}</small>
          </a>
        ))}
        {!results.length && <p>No results. Try “package” or “order”.</p>}
      </dialog>
    </>
  );
}
function Header() {
  const [open, toggle] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  return (
    <header
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
      }}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          toggle(false);
          menuButton.current?.focus();
        }
      }}
    >
      <div className="wrap">
        <div className="identity">
          <a href="/" aria-label="Mystery Hub storefront">
            <BrandLogo size="md" priority="high" />
          </a>
          <a href={base}>Developers</a>
        </div>
        <a className="backHub" href={workspace}>
          Console
        </a>
        <SearchDocs />
        <button
          ref={menuButton}
          className="burger"
          aria-label="Menu"
          aria-expanded={open}
          aria-controls="dev-menu"
          onClick={() => toggle(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
        <nav aria-label="Developers" id="dev-menu" className={open ? 'open' : ''}>
          {links.map(([name, url]) => (
            <a
              className={url === start ? 'get' : undefined}
              key={url}
              aria-current={
                url === path ||
                (url === reference && path === reference + '/payments') ||
                (url === guide && path !== start && path.startsWith(guide + '/'))
                  ? 'page'
                  : undefined
              }
              href={url}
            >
              {name}
            </a>
          ))}
          <a href="/">
            Mystery Hub <ArrowUpRight />
          </a>
        </nav>
      </div>
    </header>
  );
}
function Overview({ item }: { item: (typeof families)[number] }) {
  const { name, Icon, color, goal, example, decision } = item;

  return (
    <article className="overview wrap">
      <a href={directory}>
        <ArrowLeft />
        All APIs
      </a>
      <div className="eyebrow">
        <Icon style={{ color }} />
        Planned API
      </div>
      <h1>{name} API</h1>
      <p className="lead">{goal}</p>
      <h2>Example integration</h2>
      <p>{example}</p>
      <h2>Design considerations</h2>
      <p>{decision}</p>
      <h2>Availability</h2>
      <p>
        Only Data Bundles has sample requests today. Live access, provider coverage and technical
        specifications are pending approval.
      </p>
      <div className="actions">
        <a className="action primary" href={guide}>
          Read the docs
          <ArrowRight />
        </a>
        <a className="action" href={guide + '/security'}>
          Security guide
        </a>
      </div>
    </article>
  );
}
function Topics() {
  return (
    <nav aria-label="Documentation">
      {articles.map(({ url, group, title }, i) => (
        <div key={url}>
          {articles[i - 1]?.group !== group && <strong>{group}</strong>}
          <a href={url} aria-current={path === url ? 'page' : undefined}>
            {title}
          </a>
        </div>
      ))}
      <div>
        <strong>Tools</strong>
        <a href={reference}>API reference</a>
        <a href={pricing}>Pricing</a>
        <a href={sandbox}>Sandbox</a>
      </div>
    </nav>
  );
}
function Docs({ page }: { page: Article }) {
  const i = articles.indexOf(page);
  return (
    <div className="wrap reading">
      <aside>
        <Topics />
      </aside>
      <details>
        <summary>Documentation menu</summary>
        <Topics />
      </details>
      <article>
        <div className="eyebrow">{page.group} / Preview</div>
        <h1>{page.title}</h1>
        <p className="lead">{page.intro}</p>
        {page.sections.map(([title, body]) => (
          <section key={title} id={anchor(title)}>
            <h2>
              <a href={'#' + anchor(title)}>{title}</a>
            </h2>
            <p>{body}</p>
          </section>
        ))}
        {page.url === testGuide && <TestGuide />}
        {page.url === guide + '/errors' && <ErrorGuide />}
        {page.url !== testGuide && (
          <a className="try" href={testGuide}>
            V1 operations and downloads →
          </a>
        )}
        {page.op && (
          <section id="example">
            <h2>Authenticated test request</h2>
            <Code
              label="cURL · Test"
              value={
                samples(
                  {
                    networks: 11,
                    packages: 0,
                    recipient: 2,
                    order: 3,
                    balance: 9,
                    event: 8,
                    status: 5,
                    history: 6,
                  }[page.op],
                ).cURL
              }
            />
            <a className="try" href={reference + '#' + page.op}>
              View fields and errors <ArrowRight />
            </a>
          </section>
        )}
        {path.endsWith('/support') && (
          <a className="try" href="/help">
            Mystery Hub Help <ArrowRight />
          </a>
        )}
        {path !== sandbox && (
          <a className="try" href={sandbox}>
            <Terminal />
            Try the sandbox preview
            <ArrowRight />
          </a>
        )}
        <nav className="pager" aria-label="Related pages">
          {[articles[i - 1], articles[i + 1]].map(
            (a, n) =>
              a && (
                <a className={n ? 'next' : undefined} href={a.url} key={a.url}>
                  <small>{n ? 'Next →' : '← Previous'}</small>
                  {a.title}
                </a>
              ),
          )}
        </nav>
      </article>
      <aside>
        <nav aria-label="On this page">
          <strong>On this page</strong>
          {page.sections.map(([title]) => (
            <a key={title} href={'#' + anchor(title)}>
              {title}
            </a>
          ))}
          {page.op && <a href="#example">Authenticated test request</a>}
        </nav>
      </aside>
    </div>
  );
}
export function Portal() {
  const fullOperations = useFullOperations();
  const full = useWebsitePresentation() === 'FULL_WEBSITE' && fullOperations;
  useEffect(() => {
    document.title =
      (article?.title ??
        pageNames[path] ??
        (family ? family.name + ' API' : path === base ? 'Overview' : 'Page unavailable')) +
      ' | Mystery Hub Developers';
    const meta = document.querySelector('meta[name="description"]');
    if (meta)
      meta.setAttribute(
        'content',
        article?.intro ??
          family?.goal ??
          'Explore data bundle integration guides, preview pricing and simulate orders in Ghana.',
      );
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' });
  }, []);
  return (
    <div className="dev">
      <a href="#content" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <Header />
      <main id="content">
        {path === workspace ? (
          <Suspense fallback={<p role="status">Opening console…</p>}>
            <Workspace />
          </Suspense>
        ) : path === base ? (
          <Home full={full} />
        ) : path === product ? (
          <Product />
        ) : path === pricing ? (
          <Pricing />
        ) : path === reference ? (
          <article className="wrap overview apiReference">
            <div className="eyebrow">API reference / v1</div>
            <h1>Data bundles</h1>
            <a className="try" href={sandbox}>
              Try the browser simulator →
            </a>
            <TestGuide />
          </article>
        ) : path === sandbox || path === reference + '/payments' ? (
          <Lab interactive={path === sandbox} />
        ) : article ? (
          <Docs page={article} />
        ) : full && family ? (
          <Overview item={family} />
        ) : (
          <article className="wrap overview">
            <h1>Page unavailable</h1>
            <a href={base}>
              Developers home <ArrowRight />
            </a>
          </article>
        )}
      </main>
      <footer>
        <div className="wrap">
          <a href="/">
            Mystery Hub
            <ArrowUpRight />
          </a>
          <a href={product}>Data Bundles API</a>
          <a href={pricing}>Pricing</a>
          <a href={guide}>Documentation</a>
          <a href="/help">Help</a>
        </div>
      </footer>
    </div>
  );
}

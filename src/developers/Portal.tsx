import { useEffect, useState, useRef } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Menu,
  X,
  Search,
  Terminal,
  ChevronRight,
  CodeXml,
} from 'lucide-react';
import { BrandLogo } from '../components/common/BrandLogo';
import { base, guide, reference, sandbox } from './routes';
import { articles, families, type Article } from './content';
import { Circuit } from './Circuit';
import { Example } from './Example';
import './portal.css';

const path = location.pathname.replace(/\/$/, '');
const familyUrl = (slug: string) => base + '/apis/' + slug;
const article = articles.find((a) => a.url === path);
const family = families.find((f) => familyUrl(f.slug) === path);
const directory = base + '#apis';
const links = [
  ['Overview', base],
  ['Documentation', guide],
  ['API reference', reference],
  ['Sandbox', sandbox],
];
const anchor = (title: string) => title.toLowerCase().replaceAll(' ', '-');

function SearchDocs() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, set] = useState('');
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
      <button className="find" aria-label="Search docs" onClick={() => dialog.current?.showModal()}>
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
        <a href={base} className="identity">
          <BrandLogo size="md" priority="high" />
          <span>Developers</span>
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
              key={url}
              aria-current={
                url === path || (url === guide && path.startsWith(guide + '/')) ? 'page' : undefined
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
function Home() {
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div className="intro">
            <div className="eyebrow">
              <Terminal />
              Developer preview
            </div>
            <h1>
              Build with
              <br />
              <span>Mystery Hub</span>
            </h1>
            <p>
              Explore the APIs we’re planning for Ghana’s digital services. Start with mobile data bundles,
              right inside your own app.
            </p>
            <div className="actions">
              <a className="action primary" href={guide}>
                <BookOpen />
                Read the docs
                <ArrowRight />
              </a>
              <a className="action" href={sandbox}>
                <Terminal />
                Try sandbox
              </a>
            </div>
          </div>
          <Circuit />
        </div>
      </section>
      <section id="apis" className="wrap directory">
        <h2>Explore APIs</h2>
        <p>Preview the first integration and discover what’s planned.</p>
        <div className="families">
          {families.map(({ name, short, slug, Icon, color }, i) => (
            <a href={familyUrl(slug)} key={slug}>
              <div>
                <Icon style={{ color }} />
                <ArrowUpRight />
              </div>
              <h3>{name}</h3>
              <p>{short}</p>
              <small>{i === 0 ? 'Docs preview' : 'Planned'}</small>
            </a>
          ))}
        </div>
      </section>
      <section className="wrap journey">
        <div>
          <div className="eyebrow">
            <CodeXml />
            Data Bundles API
          </div>
          <h2>From catalogue to delivery</h2>
          <p>Plan how your server would handle a purchase. Live orders and API keys are unavailable.</p>
          <a href={reference}>
            View illustrative reference <ArrowRight />
          </a>
        </div>
        <div>
          {[
            ['Browse packages', guide + '/data-bundles'],
            ['Check recipient eligibility', guide + '/data-bundles#recipient-verification'],
            ['Track an order', guide + '/orders'],
          ].map(([name, url], i) => (
            <a key={url} href={url}>
              <span>0{i + 1}</span>
              {name}
              <ChevronRight />
            </a>
          ))}
        </div>
      </section>
    </>
  );
}
function Overview({ item }: { item: (typeof families)[number] }) {
  const { name, Icon, color, slug, goal, example, decision } = item;
  const data = slug === 'data-bundles';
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
        {data
          ? 'Explore the illustrative catalogue and simulate a lookup today.'
          : 'Only the Data Bundles family has sample requests today.'}{' '}
        Live access, provider coverage and technical specifications are pending approval.
      </p>
      <div className="actions">
        <a className="action primary" href={data ? guide + '/data-bundles' : guide}>
          {data ? 'Data Bundles guide' : 'Read the docs'}
          <ArrowRight />
        </a>
        <a className="action" href={data ? sandbox : guide + '/security'}>
          {data ? 'Try sandbox' : 'Security guide'}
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
        {path === reference && (
          <div className="method">
            <b>GET</b> /example/packages
          </div>
        )}
        {page.sections.map(([title, body]) => (
          <section key={title} id={anchor(title)}>
            <h2>
              <a href={'#' + anchor(title)}>{title}</a>
            </h2>
            <p>{body}</p>
            {(path === reference || title === 'Try a lookup') && <Example section={title} />}
          </section>
        ))}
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
        </nav>
      </aside>
    </div>
  );
}
export function Portal() {
  useEffect(() => {
    document.title =
      (article?.title ?? (family ? family.name + ' API' : path === base ? 'Overview' : 'Page unavailable')) +
      ' | Mystery Hub Developers';
    const meta = document.querySelector('meta[name="description"]');
    if (meta)
      meta.setAttribute(
        'content',
        article?.intro ?? family?.goal ?? 'Explore planned Mystery Hub APIs for digital services in Ghana.',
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
        {path === base ? (
          <Home />
        ) : article ? (
          <Docs page={article} />
        ) : family ? (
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
          <a href={directory}>Explore APIs</a>
          <a href={guide}>Documentation</a>
          <a href="/help">Help</a>
        </div>
      </footer>
    </div>
  );
}

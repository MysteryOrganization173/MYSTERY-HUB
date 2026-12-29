import { catalog, directory, origin, head, type Tool } from './registry.js';
import { injectSocialHead } from '../utils/socialHtml.js';
import { pageNames, workspace } from '../developers/routes.js';
import { dataOnlySocialHead, pageIndexingHead } from '../utils/socialMetadata.js';

export function discovery(env: Record<string, string>) {
  const full =
    env.VITE_WEBSITE_PRESENTATION === 'FULL_WEBSITE' && env.VITE_DATABASE_PROVISIONAL_RECOVERY !== 'true';
  const active = env.VITE_DATABASE_PROVISIONAL_RECOVERY !== 'true' && env.VITE_TOOLS_ENABLED === 'true';
  const pages = ['/', '/data', '/help'];
  if (full)
    pages.push(
      '/website-builder',
      '/about',
      '/services',
      ...Object.keys(pageNames).filter((path) => path !== workspace),
    );
  const tools = [directory, ...catalog];
  const paths = active ? [...pages, ...tools.map((t) => t.path)] : pages;
  const sitemap =
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    paths.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join('\n') +
    '\n</urlset>\n';
  return { paths, tools, sitemap, active, pages, full };
}
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function links(list: Tool[]) {
  return list.map((t) => `<li><a href="${t.path}">${escape(t.name)}</a> — ${escape(t.summary)}</li>`).join('');
}
export function toolsHtml(index: string, t: Tool | typeof directory, active: boolean) {
  if (!active)
    return injectSocialHead(index, {
      ...dataOnlySocialHead('home'),
      noindex: true,
      title: 'Service temporarily unavailable | Mystery Hub',
    });
  const page = head(t);
  const individual = 'id' in t;
  const crumbs = [{ name: 'Mystery Hub', path: '/' }, directory, ...(individual ? [t] : [])];
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: crumbs.map(({ name, path }, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name,
          item: origin + path,
        })),
      },
      {
        '@type': 'WebPage',
        url: page.url,
        name: page.title,
        description: t.description,
        isPartOf: { '@id': origin + '/#website' },
        mainEntity: individual
          ? {
              '@type': 'WebApplication',
              name: t.name,
              url: page.url,
              applicationCategory: 'UtilitiesApplication',
              operatingSystem: 'Web',
              publisher: { '@id': origin + '/#organization' },
            }
          : {
              '@type': 'ItemList',
              name: directory.name,
              alternateName: 'MTools',
              itemListElement: catalog.map((x, i) => ({
                '@type': 'ListItem',
                position: i + 1,
                name: x.name,
                url: origin + x.path,
              })),
            },
      },
    ],
  };
  const body = `<main style="max-width:68rem;margin:3rem auto;padding:1rem;line-height:1.8"><a href="/">Mystery Hub</a> / <a href="/tools">Mystery Tools</a><h1 style="font-size:2rem;font-weight:600">${escape(t.name)}</h1><p>${escape(t.description)}</p>${individual ? `<h2>${escape(t.question)}</h2><p>${escape(t.answer)}</p><h2>Related tools</h2>` : ''}<ul>${links(individual ? catalog.filter((x) => t.related.some((id) => id === x.id)) : catalog)}</ul><noscript>Enable JavaScript to process files on this device.</noscript></main>`;
  return injectSocialHead(index, page)
    .replace(
      '</head>',
      `<script id="mt-schema" type="application/ld+json">${JSON.stringify(graph).replaceAll('<', '\\u003c')}</script></head>`,
    )
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);
}
export function publicHead(path: string, full: boolean) {
  if (!full) return dataOnlySocialHead(path === '/data' ? 'data' : 'help');
  if (pageNames[path])
    return {
      ...dataOnlySocialHead('home'),
      title: pageNames[path] + ' | Mystery Hub Developers',
      description:
        'Explore ' +
        pageNames[path] +
        ' in the Mystery Hub developer portal for data bundle integrations in Ghana.',
      url: origin + path,
    };
  return pageIndexingHead(path);
}

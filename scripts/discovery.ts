import type { Plugin } from 'vite';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { discovery, publicHead, toolsHtml } from '../src/tools/discovery.js';
import { injectSocialHead } from '../src/utils/socialHtml.js';

export function discoveryPlugin(env: Record<string, string>): Plugin {
  let out: string;
  return {
    name: 'mh-discovery',
    apply: 'build',
    configResolved(config) {
      out = config.build.outDir;
    },
    writeBundle() {
      const index = readFileSync(out + '/index.html', 'utf8');
      const { active, tools, pages, sitemap, full } = discovery(env);
      function write(path: string, html: string) {
        mkdirSync(out + path, { recursive: true });
        writeFileSync(out + path + '/index.html', html);
      }
      for (const t of tools) write(t.path, toolsHtml(index, t, active));
      const redirects = out + '/_redirects';
      const rules = tools.map((t) => t.path + '   ' + t.path + '/index.html   200').join('\n');
      writeFileSync(redirects, rules + '\n' + readFileSync(redirects, 'utf8'));
      for (const path of pages.slice(1)) write(path, injectSocialHead(index, publicHead(path, full)));
      if (full) writeFileSync(out + '/index.html', injectSocialHead(index, publicHead('/', true)));
      writeFileSync(out + '/sitemap.xml', sitemap);
      if (env.VITE_TOOLS_ENABLED === 'true' && env.VITE_DATABASE_PROVISIONAL_RECOVERY !== 'true')
        for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
          cpSync('node_modules/pdfjs-dist/' + dir, out + '/pdf-assets/' + dir, { recursive: true });
        }
    },
  };
}

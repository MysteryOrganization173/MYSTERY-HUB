const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = __dirname, args = process.argv.slice(2);
const srv = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); fs.readFile(p.endsWith('/') ? p + 'index.html' : p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': p.endsWith('.html') || p.endsWith('/') ? 'text/html' : p.endsWith('.jpg') ? 'image/jpeg' : p.endsWith('.png') ? 'image/png' : 'application/octet-stream' }); r.end(d); }); }).listen(+(process.env.PORT||4310));
(async () => {
  const [mode, w, h, dsf, out, from, to, fps] = args; // mode: video|still|frames
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dsf });
  p.on('console', m => m.type() === 'error' && console.log('page:', m.text()));
  await p.goto(`http://localhost:${process.env.PORT||4310}/index.html`); const ev = JSON.parse(fs.readFileSync(path.join(ROOT, 'events.json')));
  await p.evaluate(e => window.setup(e), ev);
  if (mode === 'still') { await p.evaluate(n => window.render({ still: n }), from); await p.screenshot({ path: out, type: out.endsWith('.jpg') ? 'jpeg' : 'png', quality: out.endsWith('.jpg') ? 92 : undefined }); }
  else if (mode === 'at') { for (const t of from.split(',')) { await p.evaluate(t => window.render({ t }), +t); await p.screenshot({ path: out.replace('%t', t), type: 'jpeg', quality: 90 }); } }
  else { fs.mkdirSync(out, { recursive: true }); const F = +fps; const n0 = Math.round(+from * F), n1 = Math.round(+to * F); const t0 = Date.now();
    for (let i = n0; i < n1; i++) { await p.evaluate(t => window.render({ t }), i / F); await p.screenshot({ path: path.join(out, String(i).padStart(5, '0') + '.jpg'), type: 'jpeg', quality: 93 }); if (i % 60 === 0) console.log('frame', i, ((Date.now() - t0) / 1000).toFixed(0) + 's'); } }
  await b.close(); srv.close();
})();

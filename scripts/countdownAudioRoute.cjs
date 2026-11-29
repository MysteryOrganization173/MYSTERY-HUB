/**
 * Review builds only: serves the countdown's recordings at their Cloudinary URLs from a local folder laid out exactly as
 * the Cloudinary folder (webm/<id>.webm, mp3/<id>.mp3). The sandbox cannot reach Cloudinary, and the files are uploaded
 * only after the founder's approval, so the page is checked against the same URLs, cross-origin, answering as Cloudinary
 * does for an original file: CORS for any origin, byte ranges (206), the file's own content type and a long cache.
 *
 *   COUNTDOWN_REVIEW_AUDIO_DIR  default /home/claude/work/cloudinary-stage/mysteryhub/countdown-audio/v2
 */
const fs = require('fs');
const path = require('path');

const AUDIO_PREFIX = 'https://res.cloudinary.com/da6oeat7m/video/upload/mysteryhub/countdown-audio/v2/';
const AUDIO_DIR = process.env.COUNTDOWN_REVIEW_AUDIO_DIR || '/home/claude/work/cloudinary-stage/mysteryhub/countdown-audio/v2';
const TYPES = { webm: 'audio/webm', mp3: 'audio/mpeg' };

/** Registers the route on a page (after any catch-all Cloudinary route, so it takes precedence for the recordings). */
async function routeCountdownAudio(page, { onServe } = {}) {
  await page.route(`${AUDIO_PREFIX}**`, async route => {
    const request = route.request();
    const rel = decodeURIComponent(request.url().slice(AUDIO_PREFIX.length).split('?')[0]);
    const file = path.join(AUDIO_DIR, rel);
    const ext = path.extname(rel).slice(1);
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Length, Content-Range, Accept-Ranges' };
    if (!file.startsWith(AUDIO_DIR + path.sep) || !TYPES[ext] || !fs.existsSync(file)) {
      return route.fulfill({ status: 404, headers: cors, body: '' }).catch(() => undefined);
    }
    const body = fs.readFileSync(file);
    const range = /bytes=(\d*)-(\d*)/.exec(request.headers().range || '');
    const headers = { ...cors, 'content-type': TYPES[ext], 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=2592000' };
    if (range) {
      const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      const part = body.subarray(start, end + 1);
      onServe?.({ url: request.url(), bytes: part.length, range: `${start}-${end}` });
      return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': String(part.length) }, body: part }).catch(() => undefined);
    }
    onServe?.({ url: request.url(), bytes: body.length, range: null });
    return route.fulfill({ status: 200, headers: { ...headers, 'content-length': String(body.length) }, body }).catch(() => undefined);
  });
}

module.exports = { AUDIO_PREFIX, AUDIO_DIR, routeCountdownAudio };

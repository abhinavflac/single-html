import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT, parseArgs } from './lib.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8'
};

const args = parseArgs(process.argv.slice(2));
const port = Number(args.port ?? process.env.PORT ?? 4173);

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(text);
}

const server = http.createServer(async (req, res) => {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) {
      sendText(res, 405, 'Method not allowed');
      return;
    }

    const url = new URL(req.url, 'http://localhost');
    const decoded = decodeURIComponent(url.pathname);
    let file = path.resolve(ROOT, `.${decoded}`);

    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
      sendText(res, 403, 'Forbidden');
      return;
    }

    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      sendText(res, 404, 'Not found', 'text/html; charset=utf-8');
      return;
    }

    if (stat.isDirectory()) {
      file = path.join(file, 'index.html');
      try {
        stat = await fs.stat(file);
      } catch {
        sendText(res, 404, 'No index.html in this folder', 'text/html; charset=utf-8');
        return;
      }
    }

    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] ?? 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': ext === '.json' ? 'no-store' : 'no-cache'
    };

    const range = req.headers.range;
    const isHead = req.method === 'HEAD';

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start > end || start >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Content-Length': end - start + 1
      });
      if (isHead) {
        res.end();
        return;
      }
      createReadStream(file, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    if (isHead) {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
  } catch (error) {
    console.error(error);
    sendText(res, 500, 'Server error');
  }
});

server.listen(port, () => {
  console.log('');
  console.log(`  Single HTML preview`);
  console.log(`  ───────────────────`);
  console.log(`  archive   http://localhost:${port}/`);
  console.log(`  viewer    http://localhost:${port}/viewer.html?slug=<slug>`);
  console.log(`  manifest  http://localhost:${port}/manifest.json`);
  console.log('');
  console.log(`  Watching ${ROOT}`);
  console.log('  Ctrl+C to stop.');
  console.log('');
});

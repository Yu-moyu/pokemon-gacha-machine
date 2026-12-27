// Zero-dependency static server for the card gallery.
// Usage: node serve.mjs  (then open http://127.0.0.1:5174/)
// POST ./thumbs/<id>.jpg is accepted so generated thumbnails are cached on disk.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const thumbs = join(root, 'thumbs');
const port = Number(process.env.PORT || 5174);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function inside(parent, file) {
  return file === parent || file.startsWith(parent + sep);
}

createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (request.method === 'POST') {
      const name = basename(pathname);
      if (!/^[\w.-]+\.jpg$/.test(name) || !inside(thumbs, resolve(thumbs, name))) {
        response.writeHead(400).end('bad thumbnail name');
        return;
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      await mkdir(thumbs, { recursive: true });
      await writeFile(join(thumbs, name), Buffer.concat(chunks));
      response.writeHead(204).end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405).end();
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = resolve(join(root, normalize(pathname)));
    if (!inside(root, file)) {
      response.writeHead(403).end('forbidden');
      return;
    }
    const body = await readFile(file);
    const headers = {
      'Content-Type': types[extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': file.startsWith(thumbs) ? 'public, max-age=3600' : 'no-cache',
      'Accept-Ranges': 'bytes',
    };
    // Audio elements need byte ranges to seek, otherwise they restart from zero.
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      if (start > end || start >= body.length) {
        response.writeHead(416, { 'Content-Range': `bytes */${body.length}` }).end();
        return;
      }
      const chunk = body.subarray(start, end + 1);
      response.writeHead(206, {
        ...headers,
        'Content-Length': chunk.length,
        'Content-Range': `bytes ${start}-${end}/${body.length}`,
      });
      response.end(request.method === 'HEAD' ? undefined : chunk);
      return;
    }
    response.writeHead(200, { ...headers, 'Content-Length': body.length });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    if (error.code === 'ENOENT') {
      // A missing thumbnail is a normal "not generated yet" probe, not an error.
      const missingThumb = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).startsWith('/thumbs/');
      response.writeHead(missingThumb ? 204 : 404).end();
      return;
    }
    response.writeHead(500).end('server error');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`卡牌网页已启动：http://127.0.0.1:${port}/`);
});

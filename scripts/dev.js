// Local server: serves public/ and runs api/chat.js the way Vercel does.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import * as api from '../api/chat.js';
import config from '../vercel.json' with { type: 'json' };

const root = fileURLToPath(new URL('../public', import.meta.url));
const port = Number(process.env.PORT) || 3000;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};
const everywhere = config.headers.find(({ source }) => source === '/(.*)').headers;

async function runApi(req, res) {
  const handler = api[req.method];
  if (!handler) return res.writeHead(405).end();
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const response = await handler(
    new Request(`http://localhost:${port}${req.url}`, {
      method: req.method,
      headers: req.headers,
      body: req.method === 'GET' ? undefined : Readable.toWeb(req),
      duplex: 'half',
      signal: abort.signal,
    }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  await pipeline(Readable.fromWeb(response.body), res);
}

async function serveFile(pathname, res) {
  const file = normalize(join(root, pathname.endsWith('/') ? `${pathname}index.html` : pathname));
  const found = file.startsWith(root + sep) && (await stat(file).catch(() => null))?.isFile();
  if (!found) return res.writeHead(404).end('No existe');
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  await pipeline(createReadStream(file), res);
}

createServer(async (req, res) => {
  try {
    for (const { key, value } of everywhere) res.setHeader(key, value);
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === '/api/chat') await runApi(req, res);
    else await serveFile(pathname, res);
  } catch (error) {
    if (error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.name === 'AbortError') return;
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(port, () => console.log(`Eñe está en http://localhost:${port}`));

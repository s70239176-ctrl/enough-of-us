/**
 * Serves .vercel/output locally the way Vercel would (its headers, its static files, its relayer bundle), so the
 * exact files that get deployed can be checked first: npm run build:vercel && npm run serve:output
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const output = fileURLToPath(new URL('../.vercel/output', import.meta.url));
const port = Number(process.env.PORT ?? 4173);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const config = JSON.parse(readFileSync(join(output, 'config.json'), 'utf8')) as {
  routes: { src?: string; headers?: Record<string, string> }[];
};
const { default: relay } = (await import(pathToFileURL(join(output, 'functions/api/relay.func/index.mjs')).href)) as {
  default: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
};

createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  for (const route of config.routes) {
    if (route.src && route.headers && new RegExp(`^${route.src}$`).test(pathname)) {
      for (const [name, value] of Object.entries(route.headers)) res.setHeader(name, value);
    }
  }
  if (pathname === '/api/relay') {
    void relay(req, res);
    return;
  }
  const file = normalize(join(output, 'static', pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
  if (!file.startsWith(normalize(join(output, 'static'))) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`Serving .vercel/output on http://127.0.0.1:${port}`));

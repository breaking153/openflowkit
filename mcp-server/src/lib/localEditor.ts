import { createServer, type Server } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const HEALTH_PATH = '/__openflowkit_editor';
const EDITOR_PROTOCOL = 'openflowkit-document-editor/1';
const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.txt': 'text/plain',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
};

type LocalEditor = { readonly origin: string; stop(): Promise<void> };

function listen(server: Server, port: number): Promise<void> {
  return new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      server.unref();
      done();
    });
  });
}

/** Serve only the editor bundled with this MCP, on a stable loopback origin shared by local chats. */
export async function startLocalEditor(directory: string, port: number): Promise<LocalEditor | null> {
  const root = await realpath(directory).catch(() => null);
  if (!root || !(await stat(resolve(root, 'index.html')).catch(() => null))?.isFile()) return null;
  const server = createServer(async (request, response) => {
    const bound = server.address();
    if (typeof bound !== 'object' || bound === null || request.headers.host !== `127.0.0.1:${bound.port}`) {
      response.writeHead(403).end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return; }
    try {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      if (path === HEALTH_PATH) { response.writeHead(200, { 'content-type': 'text/plain' }).end(EDITOR_PROTOCOL); return; }
      const mime = MIME[extname(path === '/' ? 'index.html' : path)];
      if (!mime) { response.writeHead(404).end(); return; }
      const file = await realpath(resolve(root, '.' + (path === '/' ? '/index.html' : path)));
      if (!file.startsWith(root + sep)) { response.writeHead(404).end(); return; }
      const content = await readFile(file);
      response.writeHead(200, { 'content-type': mime, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch { response.writeHead(404).end(); }
  });
  try { await listen(server, port); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    const existing = `http://127.0.0.1:${port}`;
    const probe = await fetch(existing + HEALTH_PATH, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (probe?.ok && await probe.text().catch(() => '') === EDITOR_PROTOCOL) return { origin: existing, async stop() {} };
    await listen(server, 0);
  }
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { origin, stop: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections(); }) };
}

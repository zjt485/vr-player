import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.glsl': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/**
 * Local static server that serves the repository at /vr-player/, matching the
 * production GitHub Pages sub-path. It is test/development infrastructure and
 * is never required by the static application.
 */
export function createStaticServer({
  root = REPO_ROOT,
  base = '/vr-player/',
  swOverride = null,
} = {}) {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    if (pathname === normalizedBase.slice(0, -1)) {
      res.writeHead(301, { Location: normalizedBase });
      res.end();
      return;
    }
    if (!pathname.startsWith(normalizedBase)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    let relative = pathname.slice(normalizedBase.length);
    if (!relative || relative.endsWith('/')) relative += 'index.html';
    const absoluteRoot = path.resolve(root);
    const target = path.resolve(absoluteRoot, relative);
    if (target !== absoluteRoot && !target.startsWith(`${absoluteRoot}${path.sep}`)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    try {
      let body;
      if (relative === 'sw.js' && typeof server.swOverride === 'string') {
        body = Buffer.from(server.swOverride, 'utf8');
      } else {
        body = await fs.readFile(target);
      }
      const extension = path.extname(target).toLowerCase();
      const headers = {
        'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
        'Content-Length': body.byteLength,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
        'Service-Worker-Allowed': normalizedBase,
      };
      res.writeHead(200, headers);
      if (method === 'HEAD') res.end();
      else res.end(body);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'EISDIR') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      }
    }
  });
  server.swOverride = swOverride;
  return server;
}

async function main() {
  const args = process.argv.slice(2);
  let host = '127.0.0.1';
  let port = 4173;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--host') host = args[++i];
    else if (args[i] === '--port') port = Number(args[++i]);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('端口需在 1–65535 之间');
  }
  const server = createStaticServer();
  server.listen(port, host, () => {
    console.log(`VRFlow 本地预览：http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/vr-player/`);
    if (host === '0.0.0.0') {
      console.log('当前监听所有网卡。iPhone 需在同一局域网，并用 HTTPS 访问才能安装 Service Worker。');
    }
  });
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

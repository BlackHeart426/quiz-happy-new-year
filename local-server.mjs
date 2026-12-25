import { realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { serveFile } from './v2/static.mjs';

const root = await realpath('dist/local');
const port = Number(process.env.QUIZ_LOCAL_PORT || 4178);

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['127.0.0.1', 'localhost'].some(host => req.headers.host === host + ':' + server.address().port)) {
    return res.writeHead(403).end();
  }
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  try {
    const route = decodeURIComponent(req.url.split('?')[0]);
    const filename = await realpath(path.join(root, route === '/' ? 'index.html' : route));
    if (!filename.startsWith(root + path.sep)) return res.writeHead(404).end();
    await serveFile(req, res, filename);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) res.writeHead(error.status || 404).end();
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('Локальная игра: http://127.0.0.1:' + server.address().port + '/');
});

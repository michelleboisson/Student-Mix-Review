// Local test server: serves /public and runs the API function. Run with: npm run dev  (uses fake SoundCloud data)
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import handler from './netlify/functions/api.mjs';

const PORT = Number(process.env.PORT) || 8888;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost:' + PORT);
    if (u.pathname.startsWith('/api/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
      const r = await handler(new Request(u, { method: req.method, headers: req.headers, body }));
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = (u.pathname.startsWith('/p/') || u.pathname === '/try') ? '/view.html' : u.pathname.startsWith('/r/') ? '/review.html' : (u.pathname === '/' ? '/index.html' : u.pathname);
    const file = path.join(process.cwd(), 'public', path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    const data = await fs.readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); res.end(data);
  } catch (e) {
    const notFound = e && (e.code === 'ENOENT' || e.code === 'EISDIR');
    if (!notFound) console.error(e);
    res.writeHead(notFound ? 404 : 500); res.end(notFound ? 'Not found' : 'Server error');
  }
}).listen(PORT, () => console.log('http://localhost:' + PORT));

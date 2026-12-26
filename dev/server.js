// Serves the app's screens with made-up data, for working on them without a phone.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const port = Number(process.env.PORT ?? 4128);
createServer(async (req, res) => {
  const name = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
  if (!/^[a-z-]+\.(html|js|css)$/.test(name)) return res.writeHead(404).end();
  try {
    const file = await readFile(new URL(name === 'demo-phone.js' ? name : `../web/${name}`, import.meta.url));
    res.writeHead(200, { 'content-type': `${TYPES[name.split('.')[1]]}; charset=utf-8`, 'cache-control': 'no-store' }).end(file);
  } catch { res.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log(`Demo with made-up data: http://localhost:${port}`));

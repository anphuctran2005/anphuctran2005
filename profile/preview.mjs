// Local preview: README.md in light and dark at GitHub's profile README width.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const port = Number(process.env.PORT) || 4173;

const column = (readme, theme) =>
  readme.replace(/<picture>.*?srcset="([^"]+)".*?<img src="([^"]+)"([^>]*)><\/picture>/g, (_, dark, light, rest) =>
    `<img src="/${theme === 'dark' ? dark : light}"${rest}>`);

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (path === '/') {
      const readme = await readFile(new URL('README.md', root), 'utf8');
      const section = (theme) => `<section class="${theme}"><h2>${theme}</h2><article>${column(readme, theme)}</article></section>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8"><title>Profile README preview</title><style>
body{margin:0;font:14px system-ui}section{padding:24px 0 40px}.light{background:#fff;color:#1f2328}.dark{background:#0d1117;color:#f0f6fc}
h2,article{width:846px;margin:0 auto}article p{margin:0 0 16px}article img{max-width:100%}
</style>${section('light')}${section('dark')}`);
    } else if (/^\/profile\/cards\/[\w-]+\.svg$/.test(path)) {
      const svg = await readFile(new URL(`.${path}`, root));
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
      res.end(svg);
    } else {
      res.writeHead(404).end('Not found');
    }
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
}).listen(port, '127.0.0.1', () => console.log(`Preview: http://localhost:${port}`));

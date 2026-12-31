// site/ 를 보여 주는 작은 정적 서버. 로컬은 포트 8115 (8104는 쓰지 않는다).
// 배포(Railway)에서는 PORT 와 HOST=0.0.0.0 을 환경변수로 받는다(Dockerfile). /healthz 는 상태 확인용이다.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { SITE_DIR } from './defs.js';

const PORT = Number(process.env.PORT ?? 8115);
const HOST = process.env.HOST ?? '127.0.0.1';
if (PORT === 8104) { console.error('8104는 쓰지 않는다.'); process.exit(1); }
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

createServer(async (req, res) => {
  let path;
  // 깨진 % 표기(/%E0 등)가 오면 decodeURIComponent 가 던진다. 서버가 죽지 않게 400으로 답한다.
  try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (path === '/healthz') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end('{"status":"UP"}'); return; }
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(SITE_DIR, path));
  if (!file.startsWith(SITE_DIR + sep)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(data);
  } catch (err) {
    // /status 처럼 폴더 이름에 / 가 없으면 GitHub Pages 처럼 /status/ 로 보낸다.
    if (err?.code === 'EISDIR') { res.writeHead(301, { location: `${new URL(req.url, 'http://x').pathname}/` }).end(); return; }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('없음');
  }
}).listen(PORT, HOST, () => console.log(`http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT}/`));

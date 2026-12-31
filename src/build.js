// 사이트 하나(site/)를 만든다. 외부 패키지 없음. 방문자는 원본 API를 부르지 않는다.
//   맨 위        응답 모음: apis/ 정의 + data/<api>/ 저장 응답
//   status/      상태판:   watch/apis.json 등록부 + data/state.json, events.json, history.jsonl + content/posts/
// 쓰는 법: node src/build.js
//   DATA_GO_KR_KEY 가 있으면 그 값이 결과물에 없는지도 검사한다.
//   SITE_URL(공개 주소)이 있으면 sitemap, canonical, 피드의 절대 주소를 만든다. 없으면 site.config.json 의 siteUrl 을 쓴다.
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadDefs, validateDef, ROOT, DATA_DIR, SITE_DIR } from './defs.js';
import { scrubKeyValues, findLeaks } from './scrub.js';
import { resetIds } from './render.js';
import { apiPage, indexPage, pitfallsPage, aboutPage, errorPage, errorExamples, odcloudErrorsPage, odcloudExamples, loadContent, loadSnapshot, resetSnapshotCache } from './pages.js';
import { statusFiles, loadRegistry, STATUS_DIR } from './watch/build.js';
import { loadAutoDefs } from './auto/defs.js';
import { loadCatalog } from './auto/catalog.js';
import { paths } from './watch/store.js';

/** 원문 파일은 UTF-8로 쓴다. XML 선언에 다른 글자 집합이 적혀 있으면 BOM을 붙여, 브라우저가 선언보다 BOM을 따르게 한다(본문은 고치지 않는다). */
export const rawText = (body) => (/^\s*<\?xml[^>]*encoding\s*=\s*["'](?!utf-?8["'])/i.test(body) ? `\uFEFF${body}` : body);

// watchDataDir: 감시 기록(state.json 등)을 읽을 폴더. 따로 주지 않으면 dataDir 과 같다.
export function build({ dataDir = DATA_DIR, watchDataDir = dataDir, siteDir = SITE_DIR, keys = [], configOverride = {}, now = Date.now() } = {}) {
  resetSnapshotCache();
  // 손으로 정리한 정의 + 카탈로그로 만든 자동 정의(활용 순위 500위까지 중 실린 것)
  const catalog = loadCatalog();
  // 자동 정의는 기본 응답(ok)을 받은 것만 페이지로 낸다.
  // 자동 정의는 500위까지 모두 페이지가 된다. 데이터 페이지인데 기본 응답(ok)을 아직 못 받았으면 문서 페이지로 보인다.
  const defs = [...loadDefs(), ...loadAutoDefs(catalog).map((d) => (d.kind === 'data' && !loadSnapshot(d.id, 'ok', dataDir) ? { ...d, kind: 'doc', reason: 'fetch-failed' } : d))];
  const bad = defs.flatMap(validateDef);
  if (bad.length) throw new Error(`정의 오류:\n${bad.join('\n')}`);
  const config = { ...JSON.parse(readFileSync(join(ROOT, 'site.config.json'), 'utf8')), ...configOverride };
  resetIds();

  // 상태판. 감시 기록은 watchDataDir(보통 dataDir 과 같은 data/)에서 읽는다. 응답 모음에 페이지가 있는 API는 서로 링크한다.
  const registry = loadRegistry();
  const registered = new Set(registry.map((a) => a.id));
  const gallery = new Map(defs.filter((d) => registered.has(d.watchId)).map((d) => [d.watchId, { href: `apis/${d.id}.html`, name: d.name }]));
  const status = statusFiles({ dataDir: watchDataDir, siteUrl: config.siteUrl ?? '', now, gallery, apis: registry });
  // 응답 모음 페이지가 쓰는 감시 요약: 감시 id → 요약 한 줄, 그리고 감시 대상 수.
  config.catalog = catalog;
  config.watch = { rows: new Map(status.rows.map((r) => [r.id, r])), total: status.rows.length, dir: STATUS_DIR };

  const files = new Map();
  files.set('index.html', indexPage(defs, config, dataDir));
  files.set('pitfalls.html', pitfallsPage(defs, config, dataDir));
  files.set('about.html', aboutPage(defs, config));
  for (const def of defs) {
    files.set(`apis/${def.id}.html`, apiPage(def, config, dataDir));
    for (const s of def.samples) {
      const snap = loadSnapshot(def.id, s.id, dataDir);
      if (snap) files.set(`raw/${def.id}/${s.id}.${s.format === 'xml' ? 'xml' : 'json'}`, rawText(snap.body));
    }
  }
  const content = loadContent();
  const examples = errorExamples(defs, content, dataDir);
  const odcloud = odcloudExamples(defs, dataDir);
  if (odcloud.size) files.set('errors/odcloud.html', odcloudErrorsPage(odcloud, config));
  for (const row of content.errorCodes.rows) {
    if (examples.has(row[0])) files.set(`errors/${row[0]}.html`, errorPage(row, examples.get(row[0]), content, config));
  }
  for (const [name, text] of status.files) files.set(`${STATUS_DIR}/${name}`, text);
  // 검색 로봇용. 사이트 주소(SITE_URL 또는 site.config.json 의 siteUrl)를 알 때만 sitemap 을 만든다.
  const base = config.siteUrl ? String(config.siteUrl).replace(/\/+$/, '') : null;
  files.set('robots.txt', `User-agent: *\nAllow: /\n${base ? `Sitemap: ${base}/sitemap.xml\n` : ''}`);
  if (base) {
    const pages = [...files.keys()].filter((f) => f.endsWith('.html'));
    files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((f) => `<url><loc>${base}/${f === 'index.html' ? '' : f}</loc></url>`).join('\n')}\n</urlset>\n`);
  }
  files.set('assets/style.css', readFileSync(join(ROOT, 'src', 'assets', 'style.css'), 'utf8'));
  const codegen = readFileSync(join(ROOT, 'src', 'codegen.js'), 'utf8').replace(/^export /gm, '');
  files.set('assets/app.js', `${codegen}\n${readFileSync(join(ROOT, 'src', 'assets', 'app.js'), 'utf8')}`);
  files.set('.nojekyll', '');

  // 마지막 방어선: 내보내는 모든 파일에서 실제 키 값을 지우고, 가리지 않은 키 자리가 남았으면 만들지 않는다.
  const problems = [];
  for (const [name, content] of files) {
    const clean = scrubKeyValues(content, keys);
    const leaks = findLeaks(clean, keys);
    if (leaks.length) problems.push(`${name}: ${leaks.join(', ')}`);
    files.set(name, clean);
  }
  if (problems.length) throw new Error(`키 누출 검사 실패:\n${problems.join('\n')}`);

  rmSync(siteDir, { recursive: true, force: true });
  const made = new Set();
  for (const [name, content] of files) {
    const out = join(siteDir, name);
    const dir = dirname(out);
    // 폴더는 한 번만 만든다(파일 2천여 개마다 mkdir 을 부르면 Windows 에서 느리다).
    if (!made.has(dir)) { mkdirSync(dir, { recursive: true }); made.add(dir); }
    writeFileSync(out, content);
  }
  return { files: [...files.keys()], apis: defs.length, watched: status.rows.length, events: status.events.length, posts: status.posts.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const key = (process.env.DATA_GO_KR_KEY ?? '').trim();
  try {
    const siteUrl = (process.env.SITE_URL ?? '').trim();
    // API_WATCH_DATA_DIR, API_WATCH_SITE_DIR(시험용)가 있으면 감시 기록과 결과물 폴더를 그쪽으로 바꾼다. 응답 모음의 저장 응답은 늘 data/ 에서 읽는다.
    const r = build({ watchDataDir: dirname(paths.state), siteDir: paths.siteDir, keys: key ? [key] : [], configOverride: siteUrl ? { siteUrl } : {} });
    console.log(`만듦: 응답 모음 API ${r.apis}개, 상태판 API ${r.watched}개(이벤트 ${r.events}개, 글 ${r.posts}개), 파일 ${r.files.length}개 → ${paths.siteDir === SITE_DIR ? 'site/' : paths.siteDir}${siteUrl ? '' : ' (SITE_URL 없음: 피드 링크는 상대 경로, sitemap 없음)'}`);
  } catch (err) {
    console.error(scrubKeyValues(err.message, key ? [key] : []));
    process.exit(1);
  }
}

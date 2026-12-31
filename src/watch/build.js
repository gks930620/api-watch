// 감시 기록(data/state.json, events.json, history.jsonl)과 글(content/posts/)로 상태판 파일들을 만든다.
// 파일을 쓰지 않고 { 경로: 내용 } 으로 돌려준다. 쓰는 일은 src/build.js 가 한다(사이트의 status/ 아래).
//   index.html        상태판 (API마다 #<id> 앵커)
//   api/<id>.html     API별 페이지
//   posts/<slug>.html 글
//   feed.xml          변경·장애·종료 Atom 피드
//   status.json       같은 내용의 JSON
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { paths } from './store.js';
import { summarize } from './report.js';
import { makeScrubber, secretsFromEnv } from './redact.js';
import { buildFeed } from './feed.js';
import { frontMatter, render } from './markdown.js';
import { indexPage, apiPage, postPage } from './render.js';
import { withAutoProbes } from './auto.js';
import { loadCatalog } from '../auto/catalog.js';

/** 사이트 안에서 상태판이 들어가는 폴더 이름. 주소가 되므로 바꾸지 않는다. */
export const STATUS_DIR = 'status';

const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);
const readLines = (file) =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];

/** 감시 등록부(watch/apis.json)와 자동으로 붙인 호출 점검. */
export function loadRegistry(file = paths.apis) {
  return withAutoProbes(readJson(file, []), loadCatalog());
}

/** dataDir 의 감시 기록을 읽는다. 파일이 없으면 빈 기록이다(아직 한 번도 점검하지 않은 상태). */
export function loadWatchData(dataDir = dirname(paths.state)) {
  return {
    state: readJson(join(dataDir, 'state.json'), {}),
    events: readJson(join(dataDir, 'events.json'), []),
    history: readLines(join(dataDir, 'history.jsonl')),
  };
}

export function loadPosts(postsDir = paths.postsDir) {
  if (!existsSync(postsDir)) return [];
  const posts = readdirSync(postsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((file) => {
      const { meta, body } = frontMatter(readFileSync(join(postsDir, file), 'utf8'));
      return { slug: file.replace(/\.md$/, ''), title: meta.title ?? file, date: meta.date ?? '', updated: meta.updated, description: meta.description, body };
    });
  return posts.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/**
 * 상태판 파일들을 만든다. 돌려주는 경로는 status/ 안에서의 상대 경로다.
 * - siteUrl: 사이트 전체의 공개 주소(예: https://<사용자>.github.io/<저장소>). 피드에는 여기에 /status 를 붙여 쓴다.
 * - gallery: 감시 id → { href, name }. 응답 모음에 페이지가 있는 API에 "실제 응답 보기" 링크를 건다. href 는 사이트 맨 위 기준.
 * - env: 키를 지울 때 볼 환경 변수.
 */
export function statusFiles({ dataDir, siteUrl = '', now = Date.now(), gallery = new Map(), apis = loadRegistry(), posts = loadPosts(), env = process.env } = {}) {
  const { state, events, history } = loadWatchData(dataDir);
  const rows = summarize(apis, state, history, now);
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const base = String(siteUrl ?? '').trim().replace(/\/+$/, '');
  const statusUrl = base ? `${base}/${STATUS_DIR}` : '';

  const files = new Map();
  files.set('index.html', indexPage({ rows, events, posts, apis, gallery, statusUrl }));
  for (const api of apis) {
    files.set(`api/${api.id}.html`, apiPage({ row: rowById.get(api.id), api, state, events, apis, gallery, statusUrl }));
  }
  for (const post of posts) files.set(`posts/${post.slug}.html`, postPage({ post, html: render(post.body), statusUrl }));
  files.set('feed.xml', buildFeed({ apis, events, posts, siteUrl: statusUrl, now }));
  files.set('status.json', JSON.stringify({ generatedAt: new Date(now).toISOString(), apis: rows, events: events.slice(0, 100) }, null, 2) + '\n');

  // 내보내는 모든 글에서 키를 지운다(등록부가 참조하는 환경 변수의 값, serviceKey= 같은 질의 값).
  const scrub = makeScrubber(secretsFromEnv(apis, env));
  for (const [name, text] of files) files.set(name, scrub(text));
  return { files, rows, events, posts };
}

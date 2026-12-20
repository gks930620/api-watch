// data/ 의 상태·이벤트·기록과 content/ 의 글로 정적 사이트(site/)를 만든다.
//   index.html        상태판 (API마다 #<id> 앵커)
//   api/<id>.html     API별 페이지
//   posts/<slug>.html 글
//   feed.xml          변경·장애·종료 Atom 피드
//   status.json       같은 내용의 JSON
import { readdir, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { paths, readJson, readLines, writeText, useScrubber } from './store.js';
import { summarize } from './report.js';
import { makeScrubber, secretsFromEnv } from './redact.js';
import { buildFeed } from './feed.js';
import { frontMatter, render } from './markdown.js';
import { indexPage, apiPage, postPage } from './render.js';

const apis = await readJson(paths.apis, []);
const state = await readJson(paths.state, {});
const events = await readJson(paths.events, []);
const history = await readLines(paths.history);
const now = Date.now();
// 공개 주소. 피드의 링크를 절대 주소로 만들 때 쓴다. 예: https://<사용자>.github.io/api-watch
const siteUrl = (process.env.SITE_URL ?? '').trim();

// site/ 에 쓰는 모든 글에서 키를 지운다.
useScrubber(makeScrubber(secretsFromEnv(apis)));

const posts = [];
let files = [];
try {
  files = (await readdir(paths.postsDir)).filter((f) => f.endsWith('.md')).sort();
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}
for (const file of files) {
  const { meta, body } = frontMatter(await readFile(resolve(paths.postsDir, file), 'utf8'));
  posts.push({ slug: file.replace(/\.md$/, ''), title: meta.title ?? file, date: meta.date ?? '', updated: meta.updated, description: meta.description, body });
}
posts.sort((a, b) => String(b.date).localeCompare(String(a.date)));

const rows = summarize(apis, state, history, now);
const rowById = new Map(rows.map((r) => [r.id, r]));

// 등록부에서 빠진 API의 페이지가 남지 않게 생성물 폴더를 비우고 다시 만든다.
await rm(resolve(paths.siteDir, 'api'), { recursive: true, force: true });
await rm(resolve(paths.siteDir, 'posts'), { recursive: true, force: true });

const site = (name) => resolve(paths.siteDir, name);
await writeText(site('index.html'), indexPage({ rows, events, posts, apis }));
for (const api of apis) {
  await writeText(site(`api/${api.id}.html`), apiPage({ row: rowById.get(api.id), api, state, events, apis }));
}
for (const post of posts) {
  await writeText(site(`posts/${post.slug}.html`), postPage({ post, html: render(post.body) }));
}
await writeText(site('feed.xml'), buildFeed({ apis, events, posts, siteUrl, now }));
await writeText(
  site('status.json'),
  JSON.stringify({ generatedAt: new Date(now).toISOString(), apis: rows, events: events.slice(0, 100) }, null, 2) + '\n',
);
// GitHub Pages가 Jekyll로 다시 가공하지 않게 한다.
await writeText(site('.nojekyll'), '');
console.log(`site/ 생성 (API ${rows.length}개, 이벤트 ${events.length}개, 글 ${posts.length}개${siteUrl ? '' : ', SITE_URL 없음: 피드 링크는 상대 경로'})`);

// 감지된 변경·장애·종료를 Atom 피드(feed.xml)로 만든다. 파일을 건드리지 않는다.
import { describeEvent } from './report.js';

const xml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

const KIND_LABEL = {
  down: '응답 없음',
  recovered: '복구',
  status: '상태 코드 변경',
  schema: '응답 구조 변경',
  page: '문서 수정',
  alarm: '종료 문구',
  apierror: '오류 응답',
  apiok: '정상 응답 복구',
};
const LIFECYCLE_LABEL = { ended: '종료', moved: '이전', active: '조건 변경' };

/**
 * 피드에 실을 항목을 만든다. 최신순.
 * - 점검으로 감지한 이벤트 (data/events.json)
 * - 등록부에 날짜와 함께 적어 둔 종료·이전·조건 변경 (apis.json의 endedAt / changedAt + note)
 * - 글 (content/posts)
 */
export function feedEntries({ apis, events, posts = [], siteUrl = '' }) {
  const base = siteUrl.replace(/\/+$/, '');
  const at = (path) => (base ? `${base}/${path}` : path);
  const byId = new Map(apis.map((a) => [a.id, a]));
  const entries = [];

  for (const ev of events) {
    const api = byId.get(ev.api);
    entries.push({
      id: `tag:api-watch,2026:event/${ev.api}/${ev.probe}/${ev.kind}/${ev.time}`,
      title: `[${KIND_LABEL[ev.kind] ?? ev.kind}] ${api?.name ?? ev.api}`,
      updated: ev.time,
      link: at(`api/${ev.api}.html`),
      summary: describeEvent(ev),
      category: ev.kind,
    });
  }
  for (const api of apis) {
    const date = api.endedAt ?? api.changedAt;
    if (!date || !api.note) continue;
    const kind = api.lifecycle ?? 'active';
    entries.push({
      id: `tag:api-watch,2026:known/${api.id}/${kind}/${date}`,
      title: `[${LIFECYCLE_LABEL[kind] ?? kind}] ${api.name}`,
      updated: `${date}T00:00:00+09:00`,
      link: at(`api/${api.id}.html`),
      summary: api.source ? `${api.note} 출처: ${api.source}` : api.note,
      category: kind === 'active' ? 'changed' : kind,
    });
  }
  for (const post of posts) {
    entries.push({
      id: `tag:api-watch,2026:post/${post.slug}`,
      title: `[글] ${post.title}`,
      updated: `${post.updated ?? post.date}T00:00:00+09:00`,
      link: at(`posts/${post.slug}.html`),
      summary: post.description ?? '',
      category: 'post',
    });
  }
  return entries.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
}

/** Atom 1.0 문서를 만든다. siteUrl이 없으면 링크가 상대 경로가 된다(로컬 확인용). */
export function buildFeed({ apis, events, posts = [], siteUrl = '', now = Date.now(), limit = 100 }) {
  const base = siteUrl.replace(/\/+$/, '');
  const entries = feedEntries({ apis, events, posts, siteUrl }).slice(0, limit);
  const updated = entries.length ? new Date(Math.max(...entries.map((e) => Date.parse(e.updated)))).toISOString() : new Date(now).toISOString();
  const body = entries
    .map(
      (e) => `  <entry>
    <id>${xml(e.id)}</id>
    <title>${xml(e.title)}</title>
    <updated>${xml(new Date(e.updated).toISOString())}</updated>
    <link rel="alternate" href="${xml(e.link)}"/>
    <category term="${xml(e.category)}"/>
    <summary>${xml(e.summary)}</summary>
  </entry>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="ko">
  <id>${xml(base ? `${base}/feed.xml` : 'tag:api-watch,2026:feed')}</id>
  <title>한국 API 상태판 — 변경·장애·종료</title>
  <subtitle>한국에서 많이 쓰는 공개 API의 응답 없음, 구조 변경, 문서 수정, 종료·이전 소식</subtitle>
  <updated>${updated}</updated>
  <link rel="self" href="${xml(base ? `${base}/feed.xml` : 'feed.xml')}"/>
  <link rel="alternate" href="${xml(base ? `${base}/` : 'index.html')}"/>
  <author><name>api-watch</name></author>
${body}
</feed>
`;
}

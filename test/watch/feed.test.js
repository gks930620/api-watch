import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFeed, feedEntries } from '../../src/watch/feed.js';

const apis = [
  { id: 'aladin', name: '알라딘 Open API', lifecycle: 'ended', endedAt: '2026-10-30', note: '서비스가 끝났다.', source: 'https://blog.aladin.co.kr/openapi/17486624' },
  { id: 'datagokr-g2b', name: '나라장터 입찰공고정보', lifecycle: 'active', changedAt: '2026-11-10', note: '조회 기간이 7일로 줄었다.' },
  { id: 'datagokr-holiday', name: '특일 정보 <공휴일> & 기념일', lifecycle: 'active' },
  { id: 'odsay', name: 'ODsay', lifecycle: 'active', note: '날짜 없는 메모는 피드에 싣지 않는다.' },
];
const events = [
  { time: '2026-12-10T03:00:00.000Z', api: 'datagokr-holiday', probe: 'data', kind: 'down', detail: { error: 'timeout' } },
  { time: '2026-12-10T09:00:00.000Z', api: 'datagokr-holiday', probe: 'data', kind: 'recovered', detail: { status: 200 } },
  { time: '2026-12-09T00:00:00.000Z', api: 'datagokr-holiday', probe: 'data', kind: 'schema', detail: { added: ['$.a'], removed: [], changed: [] } },
  { time: '2026-12-08T00:00:00.000Z', api: 'aladin', probe: 'search', kind: 'alarm', detail: { text: '종료되었습니다' } },
];
const posts = [{ slug: '2026-ended-apis', title: '2026년에 종료·변경된 한국 공개 API 정리', date: '2026-12-11', description: '요약' }];
const SITE = 'https://example.github.io/api-watch/';

test('feedEntries: 감지된 이벤트, 날짜가 있는 종료·변경, 글을 최신순으로 싣는다', () => {
  const entries = feedEntries({ apis, events, posts, siteUrl: SITE });
  assert.deepEqual(
    entries.map((e) => e.category),
    ['post', 'recovered', 'down', 'schema', 'alarm', 'changed', 'ended'],
  );
  assert.equal(entries[1].link, 'https://example.github.io/api-watch/api/datagokr-holiday.html');
  assert.equal(entries[0].link, 'https://example.github.io/api-watch/posts/2026-ended-apis.html');
  assert.match(entries.at(-1).summary, /출처: https:\/\/blog\.aladin/);
  assert.equal(new Set(entries.map((e) => e.id)).size, entries.length);
});

test('buildFeed: 올바른 Atom 문서를 만들고 특수 문자를 바꾼다', () => {
  const xml = buildFeed({ apis, events, posts, siteUrl: SITE, now: Date.parse('2026-12-11T00:00:00Z') });
  assert.match(xml, /^<\?xml version="1\.0" encoding="utf-8"\?>\n<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/);
  assert.match(xml, /<link rel="self" href="https:\/\/example\.github\.io\/api-watch\/feed\.xml"\/>/);
  assert.equal((xml.match(/<entry>/g) ?? []).length, 7);
  assert.equal((xml.match(/<\/entry>/g) ?? []).length, 7);
  assert.match(xml, /\[응답 없음\] 특일 정보 &lt;공휴일&gt; &amp; 기념일/);
  assert.match(xml, /<summary>응답이 없습니다 \(timeout\)<\/summary>/);
  assert.match(xml, /\[종료\] 알라딘 Open API/);
  // 가장 새 항목의 시각이 피드의 갱신 시각이다. 내용이 같으면 피드도 같다.
  assert.match(xml, /<updated>2026-12-10T15:00:00\.000Z<\/updated>\n  <link rel="self"/);
  assert.equal(xml, buildFeed({ apis, events, posts, siteUrl: SITE, now: Date.parse('2027-01-01T00:00:00Z') }));
  // 여닫는 태그 수가 맞는지 확인한다.
  for (const tag of ['feed', 'entry', 'id', 'title', 'updated', 'summary']) {
    assert.equal((xml.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length, (xml.match(new RegExp(`</${tag}>`, 'g')) ?? []).length, tag);
  }
});

test('buildFeed: 항목이 없어도 문서가 되고, limit을 넘지 않는다', () => {
  const empty = buildFeed({ apis: [], events: [], now: Date.parse('2026-12-11T00:00:00Z') });
  assert.match(empty, /<updated>2026-12-11T00:00:00\.000Z<\/updated>/);
  assert.equal(empty.includes('<entry>'), false);
  const many = Array.from({ length: 150 }, (_, i) => ({ time: new Date(Date.parse('2026-12-01T00:00:00Z') + i * 1000).toISOString(), api: 'x', probe: 'p', kind: 'down', detail: { error: 'e' } }));
  assert.equal((buildFeed({ apis: [], events: many }).match(/<entry>/g) ?? []).length, 100);
});

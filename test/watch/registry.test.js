import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { paths, flattenProbes } from '../../src/watch/store.js';
import { probeKeyNames } from '../../src/watch/probe.js';
import { indexPage, apiPage, maskTemplate } from '../../src/watch/render.js';
import { summarize } from '../../src/watch/report.js';

const apis = JSON.parse(await readFile(paths.apis, 'utf8'));

test('등록부: id는 소문자·숫자·하이픈이고 겹치지 않는다 (다른 사이트가 #id로 링크한다)', () => {
  for (const api of apis) assert.match(api.id, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, api.id);
  assert.equal(new Set(apis.map((a) => a.id)).size, apis.length);
  const keys = flattenProbes(apis).map((p) => p.key);
  assert.equal(new Set(keys).size, keys.length);
});

test('등록부: public-api-gallery와 맞춘 공공데이터포털 API 5개가 정해진 id로 들어 있다', () => {
  const expected = {
    'datagokr-holiday': 15012690,
    'datagokr-weather-short': 15084084,
    'datagokr-animal': 15098931,
    'datagokr-nts-status': 15081808,
    'datagokr-onbid': 15157207,
  };
  for (const [id, portalId] of Object.entries(expected)) {
    const api = apis.find((a) => a.id === id);
    assert.ok(api, id);
    assert.equal(api.portalId, portalId);
    assert.equal(api.docs, `https://www.data.go.kr/data/${portalId}/openapi.do`);
    const keyed = api.probes.find((p) => p.kind === 'api');
    assert.equal(keyed.requireKey, true, `${id}: 키가 없으면 건너뛰어야 한다`);
    assert.deepEqual(probeKeyNames(keyed), ['DATA_GO_KR_KEY']);
    assert.ok(keyed.expect, `${id}: 정상 응답 판정 기준이 있어야 한다`);
  }
});

test('등록부: 키 값이 직접 적혀 있지 않다', () => {
  for (const { key, probe } of flattenProbes(apis)) {
    const m = probe.url.match(/\b(serviceKey|service_key)=([^&]*)/i);
    if (m) assert.equal(m[2], '${DATA_GO_KR_KEY}', key);
  }
});

test('등록부: 종료·이전에는 날짜·설명·출처가 있다', () => {
  for (const api of apis) {
    if (api.lifecycle === 'ended') assert.match(api.endedAt ?? '', /^\d{4}-\d{2}-\d{2}$/, api.id);
    if (api.lifecycle === 'ended' || api.lifecycle === 'moved') {
      assert.ok(api.note, api.id);
      assert.match(api.source ?? '', /^https?:\/\//, api.id);
    }
  }
});

test('페이지: API마다 #id 앵커와 api/<id>.html 링크가 있고, 키 자리는 가려서 보여 준다', () => {
  const rows = summarize(apis, {}, [], Date.parse('2026-12-11T00:00:00Z'));
  const html = indexPage({ rows, events: [], posts: [], apis });
  for (const api of apis) {
    assert.ok(html.includes(`<tr id="${api.id}">`), api.id);
    assert.ok(html.includes(`href="api/${api.id}.html"`), api.id);
  }
  assert.match(html, /rel="alternate" type="application\/atom\+xml"[^>]* href="feed\.xml"/);
  const api = apis.find((a) => a.id === 'datagokr-weather-short');
  const page = apiPage({ row: rows.find((r) => r.id === api.id), api, state: {}, events: [], apis });
  assert.match(page, /serviceKey=\*\*\*&amp;pageNo=1/);
  assert.match(page, /base_date=\{YESTERDAY\}/);
  assert.equal(page.includes('${'), false);
  assert.match(page, /href="\.\.\/feed\.xml"/);
  assert.equal(maskTemplate('https://x/?authkey=${KOREAEXIM_KEY}&d=${TODAY}'), 'https://x/?authkey=***&d={TODAY}');
});

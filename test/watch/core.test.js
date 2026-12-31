import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonShape, xmlShape, fingerprint, mergeShape } from '../../src/watch/fingerprint.js';
import { evaluate } from '../../src/watch/evaluate.js';
import { expand } from '../../src/watch/probe.js';
import { describeEvent, summarize, LABELS } from '../../src/watch/report.js';

const HOUR = 3600 * 1000;
const T0 = Date.parse('2026-12-08T00:00:00Z');

test('jsonShape: 값이 아니라 경로와 타입만 남긴다', () => {
  const shape = jsonShape({ a: 1, b: { c: 'x', d: null }, list: [{ id: 1 }, { id: 2, extra: true }] });
  assert.deepEqual(shape, {
    $: 'object',
    '$.a': 'number',
    '$.b': 'object',
    '$.b.c': 'string',
    '$.b.d': null,
    '$.list': 'array',
    '$.list[]': 'object',
    '$.list[].id': 'number',
    '$.list[].extra': 'boolean',
  });
});

test('jsonShape: 같은 경로에 타입이 섞이면 mixed, null은 타입을 덮어쓰지 않는다', () => {
  assert.equal(jsonShape([{ v: 1 }, { v: 'a' }])['$[].v'], 'mixed');
  assert.equal(jsonShape([{ v: null }, { v: 'a' }, { v: null }])['$[].v'], 'string');
});

test('xmlShape: 태그 경로를 뽑고 주석과 선언은 무시한다', () => {
  const xml = `<?xml version="1.0"?><!-- c --><response><header><code>00</code></header><body><items><item><name>a</name></item><item><name>b</name><flag/></item></items></body></response>`;
  assert.deepEqual(Object.keys(xmlShape(xml)).sort(), [
    'response',
    'response/body',
    'response/body/items',
    'response/body/items/item',
    'response/body/items/item/flag',
    'response/body/items/item/name',
    'response/header',
    'response/header/code',
  ]);
});

test('fingerprint: 형식을 구분한다', () => {
  assert.equal(fingerprint(' {"a":1}').format, 'json');
  assert.equal(fingerprint('<?xml version="1.0"?><a/>').format, 'xml');
  assert.equal(fingerprint('<!DOCTYPE html><html></html>').format, 'html');
  assert.equal(fingerprint('{broken').format, 'text');
  assert.equal(fingerprint('').format, 'empty');
});

test('mergeShape: 첫 관측은 변경이 아니고, 새 필드는 바로 추가로 잡는다', () => {
  const first = mergeShape(undefined, { a: 'string' }, T0);
  assert.equal(first.changed, false);
  const second = mergeShape(first.next, { a: 'string', b: 'number' }, T0 + HOUR);
  assert.deepEqual(second.diff.added, ['b']);
});

test('mergeShape: 필드가 잠깐 빠진 것은 무시하고 72시간 넘게 안 보이면 삭제로 잡는다', () => {
  let known = mergeShape(undefined, { a: 'string', opt: 'string' }, T0).next;
  const soon = mergeShape(known, { a: 'string' }, T0 + 5 * HOUR);
  assert.equal(soon.changed, false);
  known = soon.next;
  const later = mergeShape(known, { a: 'string' }, T0 + 80 * HOUR);
  assert.deepEqual(later.diff.removed, ['opt']);
  assert.equal('opt' in later.next.paths, false);
});

test('mergeShape: 타입 변경을 잡고, null에서 타입이 정해지는 것은 변경으로 보지 않는다', () => {
  const known = mergeShape(undefined, { n: 'number', maybe: null }, T0).next;
  const r = mergeShape(known, { n: 'string', maybe: 'string' }, T0 + HOUR);
  assert.deepEqual(r.diff.changed, [{ path: 'n', from: 'number', to: 'string' }]);
  assert.equal(r.next.paths.maybe, 'string');
});

test('evaluate: 첫 실행은 이벤트를 내지 않는다', () => {
  const { state, events } = evaluate(undefined, { status: 200, ms: 10, format: 'json', shape: { $: 'object' }, keyed: true }, T0);
  assert.deepEqual(events, []);
  assert.equal(state.status, 200);
});

test('evaluate: 상태 코드 변경과 구조 변경을 이벤트로 낸다', () => {
  let { state } = evaluate(undefined, { status: 200, ms: 10, format: 'json', shape: { a: 'string' }, keyed: true }, T0);
  let out = evaluate(state, { status: 200, ms: 10, format: 'json', shape: { a: 'string', b: 'number' }, keyed: true }, T0 + HOUR);
  assert.deepEqual(out.events.map((e) => e.kind), ['schema']);
  out = evaluate(out.state, { status: 404, ms: 10, format: 'json', shape: { error: 'string' }, keyed: true }, T0 + 2 * HOUR);
  // 새 상태 코드를 처음 본 때는 넘어간다. 화면에 보여 줄 값만 바뀐다.
  assert.deepEqual(out.events, []);
  assert.equal(out.state.status, 404);
  out = evaluate(out.state, { status: 404, ms: 10, format: 'json', shape: { error: 'string' }, keyed: true }, T0 + 3 * HOUR);
  // 두 번 연속이면 알린다. 그 코드의 구조는 처음 보는 것이었으므로 schema 이벤트는 내지 않는다.
  assert.deepEqual(out.events.map((e) => e.kind), ['status']);
  assert.deepEqual(out.events[0].detail, { from: 200, to: 404 });
  out = evaluate(out.state, { status: 404, ms: 10, format: 'json', shape: { error: 'string' }, keyed: true }, T0 + 4 * HOUR);
  assert.deepEqual(out.events, []);
});

test('evaluate: 상태 코드와 오류 응답이 한 번만 튀었다 돌아오면 이벤트를 내지 않는다', () => {
  const ok = { status: 200, ms: 10, format: 'json', shape: { a: 'string' }, keyed: true };
  const bad = { status: 503, ms: 10, format: 'json', shape: { msg: 'string' }, keyed: true, apiError: 'API 서버 오류가 발생하였습니다.' };
  let out = evaluate(undefined, ok, T0);
  const all = [];
  // 하루 네 번 중 한 번씩 실패하는 일이 사흘 이어진다.
  for (let i = 1; i <= 12; i++) {
    out = evaluate(out.state, i % 4 === 0 ? bad : ok, T0 + i * 6 * HOUR);
    all.push(...out.events);
    if (i % 4 === 0) assert.equal(out.state.apiError, bad.apiError); // 화면에는 바로 보인다
  }
  assert.deepEqual(all, []);
});

test('evaluate: 예전 기록(횟수 없이 오류 응답만 적힌 것)에서 정상으로 돌아오면 복구를 알린다', () => {
  const prev = { firstSeen: new Date(T0).toISOString(), failures: 0, down: false, shapes: {}, status: 200, apiError: 'X' };
  const out = evaluate(prev, { status: 200, ms: 10, format: 'json', shape: {}, keyed: true }, T0 + HOUR);
  assert.deepEqual(out.events.map((e) => e.kind), ['apiok']);
});

test('mergeShape: 점검을 오래 쉰 뒤 첫 점검에서 필드가 빠져도 바로 삭제로 보지 않는다', () => {
  let known = mergeShape(undefined, { a: 'string', opt: 'string' }, T0).next;
  const afterGap = mergeShape(known, { a: 'string' }, T0 + 240 * HOUR);
  assert.equal(afterGap.changed, false);
  // 다음 점검에서 다시 보이면 없던 일이 된다.
  const back = mergeShape(afterGap.next, { a: 'string', opt: 'string' }, T0 + 246 * HOUR);
  assert.equal(back.changed, false);
  assert.deepEqual(back.next.missingSince, {});
  // 계속 안 보이면 처음 빠진 것을 본 때부터 72시간 뒤에 삭제로 잡는다.
  const still = mergeShape(afterGap.next, { a: 'string' }, T0 + 300 * HOUR);
  assert.equal(still.changed, false);
  const gone = mergeShape(still.next, { a: 'string' }, T0 + 313 * HOUR);
  assert.deepEqual(gone.diff.removed, ['opt']);
});

test('evaluate: 한 번 실패는 넘어가고 두 번 연속 실패하면 down, 돌아오면 recovered', () => {
  let { state } = evaluate(undefined, { status: 200, ms: 10, format: 'text', shape: null, keyed: true }, T0);
  let out = evaluate(state, { error: 'timeout', ms: 15000, keyed: true }, T0 + HOUR);
  assert.deepEqual(out.events, []);
  out = evaluate(out.state, { error: 'timeout', ms: 15000, keyed: true }, T0 + 2 * HOUR);
  assert.deepEqual(out.events.map((e) => e.kind), ['down']);
  out = evaluate(out.state, { error: 'timeout', ms: 15000, keyed: true }, T0 + 3 * HOUR);
  assert.deepEqual(out.events, []);
  out = evaluate(out.state, { status: 200, ms: 10, format: 'text', shape: null, keyed: true }, T0 + 4 * HOUR);
  assert.deepEqual(out.events.map((e) => e.kind), ['recovered']);
});

test('evaluate: 문서 수정일 변경과 종료 문구를 이벤트로 낸다', () => {
  let { state } = evaluate(undefined, { status: 200, ms: 10, format: 'html', shape: null, extract: ['2026-01-01'], keyed: true }, T0);
  let out = evaluate(state, { status: 200, ms: 10, format: 'html', shape: null, extract: ['2026-02-01'], keyed: true }, T0 + HOUR);
  assert.deepEqual(out.events.map((e) => e.kind), ['page']);
  out = evaluate(out.state, { status: 200, ms: 10, format: 'json', shape: {}, extract: ['2026-02-01'], alarm: '서비스는 종료되었습니다', keyed: true }, T0 + 2 * HOUR);
  assert.deepEqual(out.events.map((e) => e.kind), ['alarm']);
  // 같은 문구가 계속 보여도 다시 알리지 않는다.
  out = evaluate(out.state, { status: 200, ms: 10, format: 'json', shape: {}, extract: ['2026-02-01'], alarm: '서비스는 종료되었습니다', keyed: true }, T0 + 3 * HOUR);
  assert.deepEqual(out.events, []);
});

test('expand: 환경 변수를 채우고 없는 이름을 모은다', () => {
  const missing = new Set();
  assert.equal(expand('https://x/?k=${A}&j=${B}', { A: 'a b' }, missing), 'https://x/?k=a%20b&j=');
  assert.deepEqual([...missing], ['B']);
});

test('summarize: 종료된 API는 응답이 와도 종료로 표시하고 가동률을 내지 않는다', () => {
  const apis = [
    { id: 'x', name: 'X', category: 'c', lifecycle: 'ended', probes: [{ id: 'p', kind: 'api', depth: 'gateway', url: 'u' }] },
    { id: 'y', name: 'Y', category: 'c', probes: [{ id: 'p', kind: 'api', depth: 'full', url: 'u' }] },
  ];
  const state = { 'x/p': { status: 401, ms: 5 }, 'y/p': { status: 200, ms: 7 } };
  const history = [
    { t: new Date(T0).toISOString(), k: 'x/p', ok: true },
    { t: new Date(T0).toISOString(), k: 'y/p', ok: true },
    { t: new Date(T0 + HOUR).toISOString(), k: 'y/p', ok: false },
  ];
  const [x, y] = summarize(apis, state, history, T0 + 2 * HOUR);
  assert.equal(x.health, 'ended');
  assert.equal(x.uptime, null);
  assert.equal(y.health, 'ok');
  assert.equal(y.uptime, 50);
});

test('describeEvent: 구조 변경을 문장으로 만든다', () => {
  const text = describeEvent({ kind: 'schema', detail: { added: ['$.a'], removed: [], changed: [{ path: '$.b', from: 'number', to: 'string' }] } });
  assert.match(text, /추가된 필드 \$\.a/);
  assert.match(text, /\$\.b \(number→string\)/);
});

test('summarize: 문서 페이지만 본 API는 "정상"이 아니라 "문서 확인"이다', () => {
  const apis = [
    { id: 'd', name: 'D', category: 'c', probes: [{ id: 'doc', kind: 'page', url: 'u', pattern: 'x' }] },
    { id: 'f', name: 'F', category: 'c', probes: [{ id: 'data', kind: 'api', depth: 'full', url: 'u' }, { id: 'doc', kind: 'page', url: 'u' }] },
  ];
  const state = { 'd/doc': { status: 200, ms: 5 }, 'f/data': { status: 200, ms: 5 }, 'f/doc': { status: 200, ms: 5 } };
  const [d, f] = summarize(apis, state, [], T0);
  assert.equal(d.health, 'doc');
  assert.equal(LABELS.doc, '문서 확인');
  assert.equal(d.depthLabel, '문서만 확인');
  assert.equal(f.health, 'ok', 'API 호출 프로브가 있으면 그것으로 판정한다');
});

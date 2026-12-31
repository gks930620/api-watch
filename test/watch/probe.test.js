import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { runProbe, expand, builtins, probeKeyNames, reasonOf } from '../../src/watch/probe.js';
import { evaluate } from '../../src/watch/evaluate.js';
import { summarize, LABELS } from '../../src/watch/report.js';

const FAKE = 'Fake' + 'A1b2C3d4+E5f6/G7h8'.repeat(4) + 'Zz9+/Yx==';
const T0 = Date.parse('2026-12-10T15:30:00Z'); // 한국 시간 12월 11일 00:30

// 받은 요청을 그대로 되돌려 주는 로컬 서버. 포트는 운영체제가 고른다.
let server;
let base;
const seen = [];
before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, body, type: req.headers['content-type'] });
      if (req.url.startsWith('/echo')) {
        // 원본이 오류 메시지에 호출 주소(키 포함)를 그대로 싣는 경우
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ response: { header: { resultCode: '30', resultMsg: `서비스 종료 아님, 등록되지 않은 키 ${req.url}` } } }));
      } else if (req.url.startsWith('/ok')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items: [] } } }));
      } else {
        res.writeHead(401, { 'content-type': 'text/plain' });
        res.end('Unauthorized');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

const EXPECT = '"resultCode"\\s*:\\s*"?0+"?[,}]';

test('builtins: 한국 시간 기준 날짜를 만든다', () => {
  assert.deepEqual(builtins(T0), { TODAY: '20261211', YESTERDAY: '20261210', YEAR: '2026' });
});

test('expand: 인코딩된 키와 원문 키 모두 정확히 한 번만 인코딩한다', () => {
  const once = encodeURIComponent(FAKE);
  assert.equal(expand('k=${K}', { K: FAKE }), `k=${once}`);
  assert.equal(expand('k=${K}', { K: once }), `k=${once}`);
  assert.equal(expand('k=${K}', { K: encodeURIComponent(once) }), `k=${once}`);
});

test('probeKeyNames: 날짜 변수는 키로 치지 않는다', () => {
  assert.deepEqual(probeKeyNames({ url: 'https://x/?k=${DATA_GO_KR_KEY}&d=${TODAY}&y=${YEAR}' }), ['DATA_GO_KR_KEY']);
});

test('runProbe: 키가 꼭 필요한데 없으면 호출하지 않고 건너뛴다', async () => {
  const count = seen.length;
  const result = await runProbe({ url: `${base}/ok?serviceKey=\${DATA_GO_KR_KEY}`, requireKey: true }, {}, T0);
  assert.deepEqual(result, { skipped: 'nokey', keyed: false });
  assert.equal(seen.length, count);
});

test('건너뛴 프로브: 이벤트 없이 "키 없음"으로 표시되고, 키가 생기면 정상으로 돌아온다', () => {
  const api = { id: 'a', name: 'A', category: 'c', probes: [{ id: 'data', kind: 'api', depth: 'full', requireKey: true, url: 'https://x/?serviceKey=${DATA_GO_KR_KEY}' }] };
  let out = evaluate(undefined, { skipped: 'nokey', keyed: false }, T0);
  assert.deepEqual(out.events, []);
  let [row] = summarize([api], { 'a/data': out.state }, [], T0);
  assert.equal(row.health, 'nokey');
  assert.equal(LABELS[row.health], '키 없음');

  out = evaluate(out.state, { status: 200, ms: 5, format: 'json', shape: { $: 'object' }, keyed: true }, T0 + 1000);
  assert.deepEqual(out.events, []);
  [row] = summarize([api], { 'a/data': out.state }, [], T0 + 1000);
  assert.equal(row.health, 'ok');
  assert.equal(row.depthLabel, '실제 데이터');

  // 다음에 키가 빠져도 이전에 본 구조는 지우지 않는다.
  out = evaluate(out.state, { skipped: 'nokey', keyed: false }, T0 + 2000);
  assert.deepEqual(out.events, []);
  assert.ok(out.state.shapes['200']);
});

test('runProbe: 키를 한 번만 인코딩해 보내고 날짜 변수를 채운다', async () => {
  const result = await runProbe({ url: `${base}/ok?serviceKey=\${DATA_GO_KR_KEY}&base_date=\${YESTERDAY}`, requireKey: true, expect: EXPECT }, { DATA_GO_KR_KEY: encodeURIComponent(FAKE) }, T0);
  assert.equal(result.status, 200);
  assert.equal(result.apiError, undefined);
  assert.equal(result.keyed, true);
  assert.equal(seen.at(-1).url, `/ok?serviceKey=${encodeURIComponent(FAKE)}&base_date=20261210`);
});

test('runProbe: 원본이 키를 되돌려 보내도 결과에는 남지 않는다', async () => {
  const result = await runProbe({ url: `${base}/echo?serviceKey=\${DATA_GO_KR_KEY}`, requireKey: true, expect: EXPECT, pattern: 'serviceKey=([^"&]+)' }, { DATA_GO_KR_KEY: FAKE }, T0);
  const dumped = JSON.stringify(result);
  assert.equal(dumped.includes('Fake'), false, dumped);
  assert.equal(dumped.includes(encodeURIComponent(FAKE)), false);
  assert.match(result.apiError, /등록되지 않은 키/);
  assert.match(result.apiError, /serviceKey=\*\*\*/);
  assert.match(result.alarm, /serviceKey=\*\*\*/);
  assert.deepEqual(result.extract, ['***']);
});

test('runProbe: 오류 응답은 apiError로, POST 본문은 JSON으로 보낸다', async () => {
  const result = await runProbe({ url: `${base}/deny?serviceKey=\${DATA_GO_KR_KEY}`, requireKey: true, expect: EXPECT, method: 'POST', body: { b_no: ['0000000000'] } }, { DATA_GO_KR_KEY: FAKE }, T0);
  assert.equal(result.status, 401);
  assert.equal(result.apiError, 'Unauthorized');
  assert.deepEqual({ method: seen.at(-1).method, body: seen.at(-1).body, type: seen.at(-1).type }, { method: 'POST', body: '{"b_no":["0000000000"]}', type: 'application/json' });
});

test('runProbe: 연결 실패 사유에 주소나 키가 섞이지 않는다', async () => {
  const result = await runProbe({ url: 'http://127.0.0.1:1/x?serviceKey=${DATA_GO_KR_KEY}', requireKey: true }, { DATA_GO_KR_KEY: FAKE }, T0);
  assert.ok(result.error);
  assert.equal(JSON.stringify(result).includes('Fake'), false);
});

test('evaluate: 오류 응답이 시작될 때와 풀릴 때 이벤트를 낸다', () => {
  let out = evaluate(undefined, { status: 200, ms: 5, format: 'json', shape: {}, keyed: true }, T0);
  out = evaluate(out.state, { status: 200, ms: 5, format: 'json', shape: {}, keyed: true, apiError: 'SERVICE KEY IS NOT REGISTERED ERROR.' }, T0 + 1000);
  // 첫 번째는 화면에만 보이고, 두 번 연속일 때 알린다.
  assert.deepEqual(out.events, []);
  const api = { id: 'a', name: 'A', category: 'c', probes: [{ id: 'data', kind: 'api', depth: 'full', requireKey: true, url: 'u' }] };
  assert.equal(summarize([api], { 'a/data': out.state }, [], T0)[0].health, 'denied');
  out = evaluate(out.state, { status: 200, ms: 5, format: 'json', shape: {}, keyed: true, apiError: 'SERVICE KEY IS NOT REGISTERED ERROR.' }, T0 + 2000);
  assert.deepEqual(out.events.map((e) => e.kind), ['apierror']);
  out = evaluate(out.state, { status: 200, ms: 5, format: 'json', shape: {}, keyed: true, apiError: 'SERVICE KEY IS NOT REGISTERED ERROR.' }, T0 + 2500);
  assert.deepEqual(out.events, []);
  out = evaluate(out.state, { status: 200, ms: 5, format: 'json', shape: {}, keyed: true }, T0 + 3000);
  assert.deepEqual(out.events.map((e) => e.kind), ['apiok']);
});

test('reasonOf: 포털 오류 봉투에서 사유를 뽑는다', () => {
  assert.equal(reasonOf('<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>', 200), 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR');
  assert.equal(reasonOf('{"code":-5,"msg":"API 서버 오류가 발생하였습니다."}', 503), 'API 서버 오류가 발생하였습니다.');
  assert.equal(reasonOf('<html>...</html>', 502), 'HTTP 502');
});

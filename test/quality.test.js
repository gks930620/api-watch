// 2026-12-27에 더한 것들: 0건 판정, 맞춘 요청 값, 개인사업자 가리기, 자동 점검, 키 규칙, XML 구조 기록, odcloud 오류.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classify } from '../src/auto/discover.js';
import { tunedRequest, loadTuned, loadCatalog } from '../src/auto/catalog.js';
import { soleProprietorFields, maskFor, maskForBody, loadAutoDefs } from '../src/auto/defs.js';
import { withAutoProbes, autoProbe } from '../src/watch/auto.js';
import { runProbe } from '../src/watch/probe.js';
import { secretForms } from '../src/keys.js';
import { scrubKey, maskPrivate } from '../src/scrub.js';
import { makeScrubber } from '../src/watch/redact.js';
import { expandTokens, DATA_DIR, loadDefs } from '../src/defs.js';
import { refreshLedger } from '../src/shape.js';
import { odcloudErrorOf, odcloudExamples } from '../src/pages.js';

const kind = (body, status = 200) => classify(status, '', body).kind;

test('0건 판정: 빈 목록은 데이터가 아니고, 목록 이름이 달라도 데이터를 알아본다', () => {
  assert.equal(kind('{"response":{"header":{"resultCode":"0"},"body":{"items":{"item":[]},"totalCount":0}}}'), 'empty');
  assert.equal(kind('{"currentCount":0,"data":[],"totalCount":6716}'), 'empty');
  assert.equal(kind('[{"dsSch":[{"PAGE":"1","PG_SZ":"10"}]},{"dsList":[{"PAN_ID":"1","PAN_NM":"가"}]}]'), 'success');
  assert.equal(kind('{"response":{"msgHeader":{"resultCode":0},"msgBody":{"busStationInfo":{"stationName":"가"}}}}'), 'success');
  assert.equal(kind('{"Response":{"header":{"resultCode":"200"},"body":{"items":{"item":[{"a":1}]}}}}'), 'success');
  assert.equal(kind('<response><header><resultCode>00</resultCode></header><body><dtaCo>145683</dtaCo></body></response>'), 'success');
  assert.equal(kind('<response><header><resultCode>00</resultCode></header><body><items/><totalCount>0</totalCount></body></response>'), 'empty');
  assert.equal(kind('{"response":{"body":{"item":{"kaptCode":null,"kaptName":null}},"header":{"resultCode":"00"}}}'), 'empty', '모든 칸이 null');
});

test('맞춘 요청 값: 덮어쓰고, null은 빼고, 카탈로그에 있는 API만 적는다', () => {
  const op = { url: 'https://x/y', params: [{ name: 'serviceKey' }, { name: 'a', example: '1' }, { name: 'b', example: '2' }, { name: 'numOfRows', example: '10' }] };
  assert.deepEqual(tunedRequest(op, { query: { a: '9', b: null } }).params, [['numOfRows', '3'], ['_type', 'json'], ['a', '9']]);
  assert.deepEqual(tunedRequest(op, { only: true, query: { a: '9' } }).params, [['a', '9']]);
  assert.equal(tunedRequest(op, { note: '까닭' }), null);
  const ids = new Set(loadCatalog().map((e) => String(e.portalId)));
  for (const [id, t] of Object.entries(loadTuned())) { assert.ok(ids.has(id), id); assert.ok(t.query || t.note, id); }
});

test('날짜 표시: 중기예보 발표 시각과 점 찍은 날짜', () => {
  const at = (s) => expandTokens('{midfcst}', new Date(s));
  assert.equal(at('2026-12-27T20:30:00Z'), '202612271800'); // 한국 28일 05:30 → 전날 18시
  assert.equal(at('2026-12-27T22:30:00Z'), '202612280600'); // 07:30 → 그날 06시
  assert.equal(at('2026-12-27T11:00:00Z'), '202612271800'); // 20:00 → 그날 18시
  assert.equal(expandTokens('{dotdate-1}', new Date('2026-12-27T03:00:00Z')), '2026.12.26');
});

test('개인사업자: 번호가 개인이면 상호와 주소까지 가리고, 법인만 있으면 두고, 담당자 이름은 늘 가린다', () => {
  assert.deepEqual(soleProprietorFields('{"corpNm":"가","brno":"1234567890","adrs":"나","amt":"1"}').sort(), ['adrs', 'brno', 'corpNm']);
  assert.deepEqual(soleProprietorFields('{"corpNm":"가","brno":"1248100998"}'), []);
  assert.deepEqual(soleProprietorFields('<a><ENTRPS>가</ENTRPS><BRNO>123-45-67890</BRNO></a>').sort(), ['BRNO', 'ENTRPS']);
  assert.deepEqual(maskForBody('{"ntceInsttOfclNm":"가","rprsntPrdctNm":"나","fx":"126.9"}'), ['ntceInsttOfclNm']);
  assert.deepEqual(maskFor([{ name: 'rprsntvNm' }, { name: 'rprsntQty' }]), ['rprsntvNm']);
  for (const d of loadAutoDefs().filter((x) => /\/1741000\/\w+\/history$/.test(x.request.url))) assert.ok(d.mask.includes('BPLC_NM') && d.mask.includes('ROAD_NM_ADDR'), d.id);
});

test('자동 점검: https이고 데이터가 오는 API에만 붙고, 종료·기존 점검은 건드리지 않는다', async () => {
  const e = { portalId: 1, status: 'ok', traffic: '개발계정 : 1,000', keyParam: 'serviceKey', op: { url: 'https://apis.data.go.kr/x/y', params: [] }, query: [['d', '{today-3}'], ['n', '서울']] };
  assert.equal(autoProbe(e).url, 'https://apis.data.go.kr/x/y?serviceKey=${DATA_GO_KR_KEY}&d={today-3}&n=%EC%84%9C%EC%9A%B8');
  assert.equal(autoProbe({ ...e, op: { url: 'http://a.b/x' } }), null);
  assert.equal(autoProbe({ ...e, status: 'params' }), null);
  assert.equal(autoProbe({ ...e, traffic: '개발계정 : 5' }), null);
  const doc = { id: 'doc', kind: 'page' };
  const [a, b, c] = withAutoProbes([{ portalId: 1, probes: [doc] }, { portalId: 1, lifecycle: 'ended', probes: [doc] }, { portalId: 1, probes: [{ id: 'data', kind: 'api' }] }], [e]);
  assert.deepEqual(a.probes.map((p) => p.id), ['data', 'doc']);
  assert.equal(b.probes.length, 1);
  assert.equal(c.probes.length, 1);
  assert.deepEqual(await runProbe(autoProbe(e), {}), { skipped: 'nokey', keyed: false });
});

test('키 규칙: 응답 모음과 감시가 같은 이름과 모양을 지운다', () => {
  const key = 'ab+cd/ef==ghij';
  const scrub = makeScrubber([key]);
  for (const f of secretForms(key)) { assert.ok(!scrubKey(`x ${f} y`, [key]).includes(f)); assert.ok(!scrub(`x ${f} y`).includes(f)); }
  for (const n of ['serviceKey', 'service_key', 'confmKey', 'authkey', 'crtfc_key', 'api_key', 'apiKey', 'ttbkey']) {
    assert.equal(scrubKey(`https://x/?${n}=secret&a=1`), `https://x/?${n}=***&a=1`);
    assert.equal(scrub(`https://x/?${n}=secret&a=1`), `https://x/?${n}=***&a=1`);
  }
});

test('구조 기록: XML 응답은 JSON과 따로 쌓는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shape-'));
  mkdirSync(join(dir, 'x'));
  const put = (id, body) => writeFileSync(join(dir, 'x', `${id}.json`), JSON.stringify({ fetchedAt: '2026-12-27T03:00:00Z', body }));
  put('j', '{"a":1}');
  put('x', '<r><b>1</b></r>');
  const l = refreshLedger({ id: 'x', samples: [{ id: 'j', format: 'json' }, { id: 'x', format: 'xml' }] }, dir);
  assert.deepEqual(Object.keys(l.paths), ['$', '$.a']);
  assert.deepEqual(Object.keys(l.xml.paths), ['r', 'r/b']);
  assert.deepEqual(l.xml.events, []);
});

test('odcloud 오류: 음수 코드와 status_code를 읽고, 실제로 받은 여섯 가지가 있다', () => {
  assert.equal(odcloudErrorOf({ body: '{"code":-401,"msg":"x"}' }).code, '-401');
  assert.equal(odcloudErrorOf({ body: '{"status_code":"OK","data":[]}' }), null);
  assert.deepEqual([...odcloudExamples(loadDefs(), DATA_DIR).keys()].sort(), ['-4', '-401', '-5', 'BAD_JSON_REQUEST', 'REQUEST_DATA_MALFORMED', 'TOO_LARGE_REQUEST']);
});

test('가리기: col name= 꼴 XML과, 이미 가려진 번호가 있는 응답의 상호도 가린다', () => {
  assert.equal(maskPrivate('<item><col name="brno">6180445301</col><col name="a">1</col></item>', ['brno']), '<item><col name="brno">(가림)</col><col name="a">1</col></item>');
  assert.equal(maskPrivate('{"birthday": 19940704,"lat":-35.1,"x":1,"n":null}', ['birthday', 'lat', 'n']), '{"birthday": "(가림)","lat":"(가림)","x":1,"n":null}');
  assert.deepEqual(soleProprietorFields('<item><col name="brno">6180445301</col><col name="corp_nm">가</col></item>').sort(), ['brno', 'corp_nm']);
  assert.deepEqual(soleProprietorFields('{"brno":"(가림)","frcs_nm":"가"}').sort(), ['brno', 'frcs_nm']);
  const defs = new Map(loadAutoDefs().map((d) => [d.id, d]));
  assert.ok(defs.get('15155113').mask.includes('ROAD_NM_ADDR'), '농어촌민박');
  for (const [id, f] of [['15056898', 'farmNm'], ['15058305', 'owName'], ['15061362', 'ncrMasterNum'], ['15059649', 'otdrFnm']]) assert.ok(defs.get(id).mask.includes(f), id);
});

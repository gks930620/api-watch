import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadAutoDefs } from '../src/auto/defs.js';
import { join, dirname } from 'node:path';

import { loadDefs, validateDef, expandTokens, buildRequest, kstStamp, DATA_DIR, SITE_DIR } from '../src/defs.js';
import { scrubKey, scrubKeyValues, maskPrivate, findLeaks, keyVariants } from '../src/scrub.js';
import { fetchSample, toSnapshot, FAKE_KEY } from '../src/fetch.js';
import { build } from '../src/build.js';
import { checkDirs, listFiles } from '../src/check-leak.js';
import { allCode, maskedUrl } from '../src/codegen.js';
import { itemsOf, renderDemo, manwon } from '../src/demos.js';
import { shapeOf, mergeShape, emptyLedger, stalePaths, refreshLedger, SHAPE_FILE } from '../src/shape.js';
import { errorCodeOf } from '../src/pages.js';
import { pretty, highlight } from '../src/render.js';

// 진짜 키처럼 생긴 가짜 키 (base64 꼴: + / = 가 들어 있어 인코딩하면 모양이 바뀐다)
const KEY = 'Abc+DEF/ghiJKLmnoPQRstuVWXyz0123456789+/abcdEFGHijklMNOPqrstUVWXyz0123456789abcdEFGH==';
const ENC = encodeURIComponent(KEY);
const ENC2 = encodeURIComponent(ENC);
const NOW = new Date('2026-12-11T03:00:00Z'); // 한국 시간 12-11 12:00

const defs = loadDefs();
const byId = (id) => defs.find((d) => d.id === id);
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------- 정의 ----------
test('정의: 아홉 API가 모두 검사를 통과한다', () => {
  assert.deepEqual(defs.map((d) => d.id), ['holiday', 'vilage-fcst', 'abandoned-animal', 'nts-business-status', 'onbid-realestate', 'apt-trade', 'g2b-bid', 'apt-basic', 'stock-price']);
  assert.deepEqual(defs.flatMap(validateDef), []);
});

test('정의: 빠진 것과 잘못된 것을 잡는다', () => {
  const d = clone(byId('holiday'));
  delete d.provider;
  d.portalUrl = 'http://example.com';
  d.samples[0].kind = 'weird';
  d.pitfalls[0].source = '짐작';
  d.demo.sample = 'nope';
  const errors = validateDef(d).join('\n');
  for (const word of ['provider', 'portalUrl', 'kind', 'source', 'demo.sample']) assert.match(errors, new RegExp(word));
});

test('정의: 키를 변수로 넣거나 예시에 키처럼 긴 값을 넣으면 거부한다', () => {
  const a = clone(byId('holiday'));
  a.request.params.push({ name: 'serviceKey', required: true, desc: '키', example: 'x' });
  assert.match(validateDef(a).join('\n'), /키 변수/);
  const b = clone(byId('holiday'));
  b.request.params[0].example = KEY;
  assert.match(validateDef(b).join('\n'), /키처럼 보이는/);
});

test('정의: 함정마다 근거가 있고, JSON·XML 성공 샘플과 실패 샘플이 있다', () => {
  for (const d of defs) {
    for (const p of d.pitfalls) assert.ok(p.evidence.length > 5, `${d.id}: ${p.title}`);
    assert.ok(d.samples.some((s) => s.kind === 'success' && s.format === 'json'));
    assert.ok(d.jsonOnly || d.samples.some((s) => s.kind === 'success' && s.format === 'xml'));
    assert.ok(d.samples.some((s) => s.kind === 'error' && s.fakeKey));
  }
});

// ---------- 요청 만들기 ----------
test('요청: 날짜 표시를 한국 날짜로 바꾼다', () => {
  assert.equal(expandTokens('{today}', NOW), '20261211');
  assert.equal(expandTokens('{today-1}', NOW), '20261210');
  assert.equal(expandTokens('{today+21}', NOW), '20270101');
  assert.equal(expandTokens('{year}', NOW), '2026');
  assert.equal(expandTokens('{year+1}', NOW), '2027');
  // UTC로는 전날이지만 한국은 이미 다음 날
  assert.equal(expandTokens('{today}', new Date('2026-12-10T15:30:00Z')), '20261211');
  assert.equal(kstStamp(NOW), '2026-12-11 12:00 KST');
  // 연월: 달을 넘기면 해도 넘어간다
  assert.equal(expandTokens('{ym}', NOW), '202612');
  assert.equal(expandTokens('{ym-1}', NOW), '202611');
  assert.equal(expandTokens('{ym+1}', NOW), '202701');
  assert.equal(expandTokens('{ym-1}', new Date('2027-01-05T03:00:00Z')), '202612');
  assert.equal(expandTokens('{month-1}', new Date('2027-01-05T03:00:00Z')), '12');
  assert.equal(expandTokens('{month}', NOW), '12');
});

test('요청: urlSuffix 샘플은 주소 끝만 바꾸고, 형식이 틀리면 정의 검사에 걸린다', () => {
  const d = byId('holiday');
  const s = d.samples.find((x) => x.urlSuffix);
  const r = buildRequest(d, s, { key: KEY, now: NOW });
  assert.ok(r.url.startsWith(`${d.request.url}${s.urlSuffix}?serviceKey=`));
  assert.ok(r.maskedUrl.startsWith(`${d.request.url}${s.urlSuffix}?serviceKey=***`));
  assert.ok(buildRequest(d, {}, { now: NOW }).url.startsWith(`${d.request.url}?`));
  const bad = clone(d);
  bad.samples.find((x) => x.urlSuffix).urlSuffix = '/../other?x=1';
  assert.match(validateDef(bad).join('\n'), /urlSuffix/);
  const noDate = clone(d);
  delete noDate.portalCheckedAt;
  assert.match(validateDef(noDate).join('\n'), /portalCheckedAt/);
});

test('요청: 화면용 주소의 키 자리는 항상 *** 이고, 보낼 주소에만 키가 들어간다', () => {
  const r = buildRequest(byId('holiday'), { params: { solMonth: null } }, { key: KEY, now: NOW });
  assert.match(r.maskedUrl, /\?serviceKey=\*\*\*&solYear=2026&_type=json/);
  assert.ok(!r.maskedUrl.includes('solMonth'));
  assert.ok(r.url.includes(`serviceKey=${ENC}`));
  for (const v of keyVariants(KEY)) assert.ok(!r.maskedUrl.includes(v));
  // 이미 인코딩된 키는 한 번 더 인코딩하지 않는다
  assert.ok(buildRequest(byId('holiday'), {}, { key: ENC, now: NOW }).url.includes(`serviceKey=${ENC}&`));
  // 키 없이 만들면 보낼 주소도 ***
  assert.equal(buildRequest(byId('holiday'), {}, { now: NOW }).url, buildRequest(byId('holiday'), {}, { now: NOW }).maskedUrl);
});

test('요청: POST는 본문을 만들고, 한글 값은 인코딩한다', () => {
  const nts = buildRequest(byId('nts-business-status'), {}, { key: KEY, now: NOW });
  assert.equal(nts.method, 'POST');
  assert.equal(nts.body, '{"b_no":["1248100998"]}');
  assert.ok(!nts.maskedUrl.includes('b_no'));
  const noKey = buildRequest(byId('nts-business-status'), { noKey: true }, { key: KEY, now: NOW });
  assert.ok(!noKey.url.includes('serviceKey'));
  const onbid = buildRequest(byId('onbid-realestate'), {}, { now: NOW });
  assert.ok(onbid.maskedUrl.includes(`lctnSdnm=${encodeURIComponent('서울특별시')}`));
  assert.ok(onbid.maskedUrl.includes('bidPrdYmdStart=20261204&bidPrdYmdEnd=20261225'));
});

// ---------- 키 지우기 ----------
test('가리기: 키의 원문·인코딩 한 번·두 번을 모두 지운다', () => {
  const text = `a ${KEY} b ${ENC} c ${ENC2} d`;
  const out = scrubKey(text, [KEY]);
  assert.equal(out, 'a *** b *** c *** d');
  // Encoding 키를 넘겨도 Decoding 꼴까지 지운다
  assert.equal(scrubKey(text, [ENC]), 'a *** b *** c *** d');
  assert.equal(scrubKeyValues(text, [KEY]), 'a *** b *** c *** d');
});

test('가리기: 키를 몰라도 serviceKey= 꼴과 JSON·헤더 꼴을 지운다', () => {
  assert.equal(scrubKey('https://x/y?serviceKey=SOMETHING%2Bsecret&pageNo=1'), 'https://x/y?serviceKey=***&pageNo=1');
  assert.equal(scrubKey('GET /a?pageNo=1&ServiceKey=abc123 failed'), 'GET /a?pageNo=1&ServiceKey=*** failed');
  assert.equal(scrubKey('{"serviceKey": "abc123", "n": 1}'), '{"serviceKey": "***", "n": 1}');
  assert.equal(scrubKey('X-Service-Key: abc123'), 'X-Service-Key: ***');
  assert.equal(scrubKey('Authorization: Infuser abc123'), 'Authorization: Infuser ***');
  assert.equal(scrubKey('serviceKey=***&a=1'), 'serviceKey=***&a=1');
  assert.equal(scrubKey(null), null);
});

test('가리기: 누출 검사가 남은 키와 가리지 않은 키 자리를 찾는다', () => {
  assert.deepEqual(findLeaks('url?serviceKey=***&a=1', [KEY]), []);
  assert.deepEqual(findLeaks('params.put("serviceKey", System.getenv("DATA_GO_KR_KEY"));', [KEY]), []);
  assert.deepEqual(findLeaks('--data-urlencode "serviceKey=***"', [KEY]), []);
  assert.equal(findLeaks(`x ${ENC2} y`, [KEY]).length, 1);
  assert.equal(findLeaks(`x ${KEY} y`, [KEY]).length, 1);
  assert.equal(findLeaks('url?serviceKey=abcd1234&a=1').length, 1);
  assert.equal(findLeaks('{"serviceKey":"abcd1234"}').length, 1);
});

test('가리기: 개인정보 필드와 휴대전화 번호를 가리고 나머지는 그대로 둔다', () => {
  const json = '{ "careNm" : "한라보호소", "careTel" : "064-123-4567", "careOwnerNm":"홍길동", "specialMark" : "연락 010-1234-5678 또는 01098765432" }';
  const out = maskPrivate(json, ['careTel', 'careOwnerNm']);
  assert.equal(out, '{ "careNm" : "한라보호소", "careTel" : "(가림)", "careOwnerNm":"(가림)", "specialMark" : "연락 010-****-**** 또는 010-****-****" }');
  assert.doesNotThrow(() => JSON.parse(out));
  const xml = '<careTel>064-123-4567</careTel><careNm>한라보호소</careNm><careOwnerNm>홍길동</careOwnerNm>';
  assert.equal(maskPrivate(xml, ['careTel', 'careOwnerNm']), '<careTel>(가림)</careTel><careNm>한라보호소</careNm><careOwnerNm>(가림)</careOwnerNm>');
  // 날짜·번호 같은 다른 숫자는 건드리지 않는다
  assert.equal(maskPrivate('"locdate":20261225,"desertionNo":"450650202603037","pnu":"1154510200011470000"'), '"locdate":20261225,"desertionNo":"450650202603037","pnu":"1154510200011470000"');
});

test('가리기: "이름:N"은 앞 낱말 N개만 남긴다(온비드 주소는 시·구·동까지)', () => {
  const addr = '서울특별시 마포구 성산동 27 더클래식 제지1층 제101호';
  const json = `{"onbidCltrNm":"${addr}","lctnEmdNm":"성산동","ltnoPnu":"1144012500000270000"}`;
  const out = maskPrivate(json, ['onbidCltrNm:3', 'ltnoPnu']);
  assert.equal(out, '{"onbidCltrNm":"서울특별시 마포구 성산동 (이하 가림)","lctnEmdNm":"성산동","ltnoPnu":"(가림)"}');
  assert.doesNotThrow(() => JSON.parse(out));
  assert.equal(maskPrivate(`<onbidCltrNm>${addr}</onbidCltrNm>`, ['onbidCltrNm:3']), '<onbidCltrNm>서울특별시 마포구 성산동 (이하 가림)</onbidCltrNm>');
  // 낱말이 N개 이하면 그대로 둔다
  assert.equal(maskPrivate('{"onbidCltrNm":"서울특별시 마포구"}', ['onbidCltrNm:3']), '{"onbidCltrNm":"서울특별시 마포구"}');
});

test('가리기: 저장된 온비드 응답에 동·호수와 필지 번호가 남아 있지 않다', () => {
  const dir = join(DATA_DIR, 'onbid-realestate');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) {
    const body = String(JSON.parse(readFileSync(join(dir, f), 'utf8')).body ?? '');
    assert.doesNotMatch(body, /제\s?\S*\d+호/, `${f}에 호수가 남아 있다`);
    assert.doesNotMatch(body, /\d{19}/, `${f}에 필지 번호(PNU)가 남아 있다`);
  }
});

// ---------- 받기 ----------
const fakeFetch = (status, body, seen = {}) => async (url, init) => {
  seen.url = url; seen.init = init;
  return new Response(typeof body === 'function' ? body(url) : body, { status, headers: { 'content-type': 'application/json' } });
};

test('받기: 원본이 키를 되돌려 보내도 저장할 내용에는 없다', async () => {
  const def = byId('holiday');
  const sample = def.samples.find((s) => s.id === 'ok-json-single');
  const seen = {};
  const body = (url) => `{"response":{"header":{"resultCode":"00","resultMsg":"echo ${url} ${KEY} ${ENC2}"},"body":{"items":""}}}`;
  const r = await fetchSample(def, sample, { key: KEY, now: NOW, fetchImpl: fakeFetch(200, body, seen) });
  assert.ok(r.ok);
  assert.ok(seen.url.includes(ENC), '실제 요청에는 키가 들어간다');
  const stored = JSON.stringify(r.snap);
  for (const v of keyVariants(KEY)) assert.ok(!stored.includes(v));
  assert.match(r.snap.request.url, /serviceKey=\*\*\*/);
  assert.equal(r.snap.fetchedAt, NOW.toISOString());
  assert.deepEqual(findLeaks(stored, [KEY]), []);
});

test('받기: 틀린 키 샘플은 실제 키를 보내지 않는다', async () => {
  const def = byId('holiday');
  const seen = {};
  const body = '{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"errMsg":"SERVICE_KEY_IS_NOT_REGISTERED_ERROR","returnAuthMsg":"x","returnReasonCode":"30"}}}';
  const r = await fetchSample(def, def.samples.find((s) => s.id === 'bad-key'), { key: KEY, now: NOW, fetchImpl: fakeFetch(403, body, seen) });
  assert.ok(r.ok);
  assert.ok(seen.url.includes(FAKE_KEY) && !seen.url.includes(ENC));
  assert.ok(!JSON.stringify(r.snap).includes(FAKE_KEY));
});

test('받기: 기대한 모양이 아니면 저장하지 않고, 연결 실패 사유에 주소가 섞이지 않는다', async () => {
  const def = byId('nts-business-status');
  const sample = def.samples.find((s) => s.id === 'ok-json');
  const down = await fetchSample(def, sample, { key: KEY, now: NOW, fetchImpl: fakeFetch(503, '{"code":-5,"msg":"API 서버 오류가 발생하였습니다."}') });
  assert.equal(down.ok, false);
  assert.match(down.reason, /HTTP 503/);
  const boom = async (url) => { throw new Error(`fetch failed for ${url}`); };
  const failed = await fetchSample(def, sample, { key: KEY, now: NOW, fetchImpl: boom });
  assert.equal(failed.ok, false);
  for (const v of keyVariants(KEY)) assert.ok(!failed.reason.includes(v));
  assert.ok(!failed.reason.includes('odcloud'));
});

test('받기: 저장 모양에 개인정보 가리기가 적용된다', () => {
  const def = byId('abandoned-animal');
  const req = buildRequest(def, def.samples[0], { key: KEY, now: NOW });
  const snap = toSnapshot({ def, sample: def.samples[0], req, status: 200, contentType: 'application/json', now: NOW, keys: [KEY],
    body: '{"careTel" : "064-000-0000","careOwnerNm" : "아무개","careNm" : "보호소"}' });
  assert.equal(snap.body, '{"careTel" : "(가림)","careOwnerNm" : "(가림)","careNm" : "보호소"}');
  assert.deepEqual(snap.masked, def.mask);
});

// ---------- 코드, 화면 조각 ----------
test('코드: 네 언어 모두 주소와 변수를 담고 키 값은 담지 않는다', () => {
  const spec = { method: 'GET', url: 'https://apis.data.go.kr/a/b', keyParam: 'serviceKey', query: [['solYear', '2026'], ['name', '서울 "특별시"']], body: null };
  const code = allCode(spec);
  assert.deepEqual(Object.keys(code), ['curl', 'java', 'python', 'javascript']);
  for (const c of Object.values(code)) {
    assert.ok(c.includes('https://apis.data.go.kr/a/b'));
    assert.ok(c.includes('solYear'));
    assert.deepEqual(findLeaks(c), []);
  }
  assert.ok(code.curl.includes('serviceKey=***'));
  assert.ok(code.python.includes('서울 \\"특별시\\"'));
  assert.equal(maskedUrl(spec), `https://apis.data.go.kr/a/b?serviceKey=***&solYear=2026&name=${encodeURIComponent('서울 "특별시"')}`);
  const post = allCode({ ...spec, method: 'POST', body: '{"b_no":["1248100998"]}' });
  for (const c of Object.values(post)) assert.ok(c.includes('1248100998'));
});

test('화면: 목록 꺼내기는 배열·객체·빈 글자·빈 객체를 모두 배열로 만든다', () => {
  assert.equal(itemsOf({ response: { body: { items: { item: [{ a: 1 }, { a: 2 }] } } } }).length, 2);
  assert.deepEqual(itemsOf({ response: { body: { items: { item: { a: 1 } } } } }), [{ a: 1 }]);
  assert.deepEqual(itemsOf({ response: { body: { items: '' } } }), []);
  assert.deepEqual(itemsOf({ response: { body: { items: {} } } }), []);
  assert.deepEqual(itemsOf({ body: { items: { item: [{ a: 1 }] } } }), [{ a: 1 }]);
  assert.deepEqual(itemsOf({ result: { resultCode: '03' } }), []);
  assert.deepEqual(itemsOf({ response: { header: { resultCode: '10' } } }), []);
});

test('화면: 응답 안의 HTML은 글자로만 나온다', () => {
  const evil = '{"response":{"body":{"items":{"item":{"dateName":"<script>alert(1)</script>","isHoliday":"Y","locdate":20260101}}}}}';
  const demo = renderDemo('holiday-calendar', evil);
  assert.ok(!demo.includes('<script>'));
  assert.ok(demo.includes('&lt;script&gt;'));
  assert.ok(!highlight(evil, 'json').includes('<script>'));
  assert.ok(!highlight('<a><script>x</script></a>', 'xml').includes('<script>'));
  assert.equal(renderDemo('holiday-calendar', 'not json'), null);
  assert.equal(renderDemo('holiday-calendar', '{"response":{"body":{"items":""}}}'), null);
});

test('화면: 한 줄 응답에 줄바꿈만 넣고, 이미 여러 줄이면 그대로 둔다', () => {
  assert.equal(pretty('{"a":{"b":1}}', 'json'), '{\n  "a": {\n    "b": 1\n  }\n}');
  assert.equal(pretty('<r><h><c>00</c></h><items/></r>', 'xml'), '<r>\n  <h>\n    <c>00</c>\n  </h>\n  <items/>\n</r>');
  const multi = '{\n  "a" : 1,\n  "b" : 2,\n  "c" : 3\n}';
  assert.equal(pretty(multi, 'json'), multi);
  assert.equal(pretty('oops', 'json'), 'oops');
});

// ---------- 만들기 결과 ----------
// 자동 페이지는 300개가 넘어 테스트마다 다 만들면 느리다. 임시 폴더에는 손으로 정리한 API, 감시 기록, 자동 페이지 3개만 복사한다.
// (자동 정의는 기본 응답(ok)이 있는 것만 페이지가 되므로, 복사하지 않은 것은 만들어지지 않는다.)
const AUTO_IN_TEMP = loadAutoDefs().filter((d) => existsSync(join(DATA_DIR, d.id, 'ok.json'))).slice(0, 3).map((d) => d.id);
function buildTemp(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-'));
  const dataDir = join(dir, 'data');
  const siteDir = join(dir, 'site');
  mkdirSync(dataDir);
  if (existsSync(DATA_DIR)) {
    for (const name of readdirSync(DATA_DIR)) {
      if (/^\d+$/.test(name) && !AUTO_IN_TEMP.includes(name)) continue;
      cpSync(join(DATA_DIR, name), join(dataDir, name), { recursive: true });
    }
  }
  if (mutate) mutate(dataDir);
  return { dir, dataDir, siteDir };
}

test('만들기: 페이지가 모두 나오고 API 페이지에 아홉 구역이 있다', () => {
  const t = buildTemp();
  try {
    const r = build({ dataDir: t.dataDir, siteDir: t.siteDir });
    // 활용 순위 500위까지 모두 페이지가 된다(데이터가 없는 것은 문서 페이지). 손으로 정리한 9개 + 자동 정의.
    assert.equal(r.apis, 9 + loadAutoDefs().length);
    assert.equal(r.apis, 500);
    for (const f of ['index.html', 'pitfalls.html', 'about.html', 'assets/style.css', 'assets/app.js', '.nojekyll', 'robots.txt', 'errors/30.html']) assert.ok(existsSync(join(t.siteDir, f)), f);
    for (const d of defs) {
      const html = readFileSync(join(t.siteDir, 'apis', `${d.id}.html`), 'utf8');
      for (const id of ['overview', 'request', 'response', 'fields', 'failures', 'pitfalls', 'code', 'demo', 'status']) assert.ok(html.includes(`id="${id}"`), `${d.id} #${id}`);
      for (const id of ['req-url', 'code-curl', 'code-java', 'code-python', 'code-javascript', 'api-spec']) assert.ok(html.includes(`id="${id}"`), `${d.id} #${id}`);
      assert.ok(html.includes(`${d.request.keyParam}=***`));
      assert.ok(html.includes(d.portalUrl) && html.includes(d.provider) && html.includes(d.license));
      assert.ok(html.includes('<html lang="ko">'));
      const spec = JSON.parse(html.match(/<script type="application\/json" id="api-spec">(.*?)<\/script>/s)[1]);
      assert.equal(spec.url, d.request.url);
      assert.ok(!JSON.stringify(spec).includes('{today'));
    }
    const index = readFileSync(join(t.siteDir, 'index.html'), 'utf8');
    assert.equal((index.match(/data-card/g) ?? []).length, 9);
    // 필드 이름으로 찾을 수 있다
    assert.match(index, /data-text="[^"]*\blocdate\b/);
    assert.ok(existsSync(join(t.siteDir, 'errors', 'odcloud.html')));
    // 사이트 주소를 모를 때는 sitemap 과 canonical 을 만들지 않는다
    assert.ok(!existsSync(join(t.siteDir, 'sitemap.xml')));
    assert.ok(!index.includes('rel="canonical"'));
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('만들기: 안쪽 링크가 모두 실제 파일을 가리키고, 바깥 자원을 불러오지 않는다', () => {
  const t = buildTemp();
  try {
    build({ dataDir: t.dataDir, siteDir: t.siteDir });
    for (const file of listFiles(t.siteDir).filter((f) => f.endsWith('.html'))) {
      const html = readFileSync(file, 'utf8');
      for (const m of html.matchAll(/(?:href|src)="([^"#]+)(?:#[^"]*)?"/g)) {
        const ref = m[1].replace(/&amp;/g, '&');
        if (/^https?:/.test(ref)) continue;
        assert.ok(existsSync(join(dirname(file), ref)), `${file} → ${ref}`);
      }
      // 글꼴·스크립트·이미지를 바깥에서 가져오지 않는다 (file:// 과 오프라인에서도 열려야 한다)
      assert.ok(!/<(script|link|img)[^>]+(src|href)="https?:/.test(html), file);
    }
    const app = readFileSync(join(t.siteDir, 'assets', 'app.js'), 'utf8');
    assert.ok(!/XMLHttpRequest|^export /m.test(app));
    assert.doesNotThrow(() => new Function(app.replace(/document|window|navigator|localStorage|matchMedia/g, '_x')), 'app.js 문법');
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('만들기: 저장 응답이 하나도 없어도 페이지는 만들어진다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-'));
  try {
    mkdirSync(join(dir, 'data'));
    build({ dataDir: join(dir, 'data'), siteDir: join(dir, 'site') });
    const html = readFileSync(join(dir, 'site', 'apis', 'holiday.html'), 'utf8');
    assert.ok(html.includes('아직 받지 못했다'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- 키 누출 ----------
test('누출: 저장 응답에 가리지 않은 키 자리가 있으면 만들기가 멈춘다', () => {
  const t = buildTemp((dataDir) => {
    mkdirSync(join(dataDir, 'holiday'), { recursive: true });
    writeFileSync(join(dataDir, 'holiday', 'ok-json-single.json'), JSON.stringify({
      api: 'holiday', sample: 'ok-json-single', fetchedAt: NOW.toISOString(), status: 200, contentType: 'application/json',
      request: { method: 'GET', url: 'https://apis.data.go.kr/x?serviceKey=LEAKED1234&solYear=2026', body: null }, body: '{}',
    }));
  });
  try {
    assert.throws(() => build({ dataDir: t.dataDir, siteDir: t.siteDir }), /키 누출 검사 실패/);
    assert.ok(!existsSync(t.siteDir), '실패하면 site를 만들지 않는다');
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('누출: 저장 응답에 실제 키 값이 숨어 있어도 결과물에는 없다', () => {
  const t = buildTemp((dataDir) => {
    mkdirSync(join(dataDir, 'holiday'), { recursive: true });
    writeFileSync(join(dataDir, 'holiday', 'ok-json-single.json'), JSON.stringify({
      api: 'holiday', sample: 'ok-json-single', fetchedAt: NOW.toISOString(), status: 200, contentType: 'application/json',
      request: { method: 'GET', url: 'https://apis.data.go.kr/x?serviceKey=***&solYear=2026', body: null },
      body: `{"msg":"${KEY} / ${ENC} / ${ENC2}"}`,
    }));
  });
  try {
    build({ dataDir: t.dataDir, siteDir: t.siteDir, keys: [KEY] });
    assert.deepEqual(checkDirs([t.siteDir], [KEY]).found, []);
    // 검사기 자체가 동작하는지: 가리지 않은 data 쪽은 걸려야 한다
    assert.equal(checkDirs([t.dataDir], [KEY]).found.length, 1);
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('누출: 지금 저장소의 data/ 와 site/ 에 키나 가리지 않은 키 자리가 없다', () => {
  const real = (process.env.DATA_GO_KR_KEY ?? '').trim();
  const { count, found } = checkDirs([DATA_DIR, SITE_DIR], real ? [real] : []);
  assert.deepEqual(found, []);
  assert.ok(count >= 0);
  for (const file of listFiles(DATA_DIR)) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes(FAKE_KEY), `${file}: 가짜 키도 남기지 않는다`);
    assert.doesNotMatch(text, /(?<!\d)01[016789][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)(?<!\*{4})/, `${file}: 휴대전화 번호 꼴`);
  }
});

test('개인정보: 저장된 유기동물 응답의 전화·대표자 값은 모두 가려져 있다', () => {
  const dir = join(DATA_DIR, 'abandoned-animal');
  for (const file of listFiles(dir).filter((f) => !f.endsWith(SHAPE_FILE))) {
    const body = JSON.parse(readFileSync(file, 'utf8')).body;
    for (const m of body.matchAll(/"(careTel|careOwnerNm|chargeNm|officetel)"\s*:\s*"([^"]*)"/g)) assert.equal(m[2], '(가림)', file);
    for (const m of body.matchAll(/<(careTel|careOwnerNm|chargeNm|officetel)>([^<]*)</g)) assert.equal(m[2], '(가림)', file);
  }
});

// ---------- 구조 기록 ----------
test('구조: 경로와 타입만 모으고 값은 담지 않는다', () => {
  const s = shapeOf({ a: { items: [{ n: 1, t: 'secret-value' }, { n: '2', extra: null }] }, e: '' });
  assert.deepEqual([...s.get('$.a.items[].n')].sort(), ['number', 'string']);
  assert.deepEqual([...s.get('$.a.items[].extra')], ['null']);
  assert.deepEqual([...s.get('$.a.items')], ['array']);
  assert.ok(!JSON.stringify([...s]).includes('secret-value'));
});

test('구조: 기준선 날에 본 것은 변화가 아니고, 그 뒤 처음 본 필드와 타입만 기록한다', () => {
  const l = emptyLedger('x');
  mergeShape(l, { items: [{ a: 1 }] }, '2026-12-11', 's1');
  mergeShape(l, { items: '' }, '2026-12-11', 's2'); // 같은 날의 다른 샘플
  assert.equal(l.since, '2026-12-11');
  assert.deepEqual(l.events, []);
  assert.deepEqual(l.paths['$.items'].types, ['array', 'string']);

  mergeShape(l, { items: [{ a: 1 }] }, '2026-12-12', 's1');
  assert.deepEqual(l.events, [], '같은 구조면 변화 없음');
  assert.equal(l.paths['$.items[].a'].lastSeen, '2026-12-12');

  mergeShape(l, { items: [{ a: '1', b: true }] }, '2026-12-13', 's1');
  assert.equal(l.events.length, 1);
  assert.deepEqual(l.events[0].added, ['$.items[].b']);
  assert.deepEqual(l.events[0].typeChanges, [{ path: '$.items[].a', type: 'string' }]);
  assert.equal(l.paths['$.items[].b'].firstSeen, '2026-12-13');

  const before = JSON.stringify(l);
  mergeShape(l, { items: [{ a: '1', b: true }] }, '2026-12-13', 's1');
  assert.equal(JSON.stringify(l), before, '같은 것을 다시 합쳐도 그대로');
});

test('구조: 오래 안 보인 필드를 찾는다', () => {
  const l = emptyLedger('x');
  mergeShape(l, { a: 1, gone: 1 }, '2026-12-01', 's');
  mergeShape(l, { a: 1 }, '2026-12-05', 's');
  assert.deepEqual(stalePaths(l), []);
  mergeShape(l, { a: 1 }, '2026-12-20', 's');
  assert.deepEqual(stalePaths(l), [{ path: '$.gone', lastSeen: '2026-12-01' }]);
});

test('구조: 저장된 응답으로 기록 파일을 만들고, 새 필드가 생기면 API 페이지에 나온다', () => {
  const t = buildTemp((dataDir) => {
    rmSync(join(dataDir, 'holiday', SHAPE_FILE), { force: true });
    const d = byId('holiday');
    const first = refreshLedger(d, dataDir);
    assert.ok(first.since && Object.keys(first.paths).length > 10);
    assert.deepEqual(first.events, []);
    // 다음 날 새 필드가 든 응답이 왔다고 치자
    const f = join(dataDir, 'holiday', 'ok-json-single.json');
    const snap = JSON.parse(readFileSync(f, 'utf8'));
    const body = JSON.parse(snap.body);
    body.response.body.brandNewField = 1;
    snap.body = JSON.stringify(body);
    snap.fetchedAt = new Date(Date.parse(snap.fetchedAt) + 86400000).toISOString();
    writeFileSync(f, JSON.stringify(snap));
    const second = refreshLedger(d, dataDir);
    assert.deepEqual(second.events.map((e) => e.added), [['$.response.body.brandNewField']]);
  });
  try {
    build({ dataDir: t.dataDir, siteDir: t.siteDir });
    const html = readFileSync(join(t.siteDir, 'apis', 'holiday.html'), 'utf8');
    assert.match(html, /처음 본 필드 <code>response\.body\.brandNewField<\/code>/);
    // 기록 파일은 원문 파일로 내보내지 않는다
    assert.ok(!listFiles(join(t.siteDir, 'raw')).some((f) => f.includes('_shape')));
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

// ---------- 오류 코드 페이지, 검색 로봇용 파일 ----------
test('오류 코드: 실패 응답에서 코드와 이름을 꺼내고 정상 코드는 건너뛴다', () => {
  const trad = { style: 'traditional' };
  const err = { kind: 'error' };
  assert.deepEqual(errorCodeOf(trad, err, { body: '{ "cmmMsgHeader": { "errMsg": "SERVICE_KEY_IS_NOT_REGISTERED_ERROR", "returnAuthMsg": "x", "returnReasonCode": "30" } }' }), { code: '30', name: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' });
  assert.deepEqual(errorCodeOf(trad, err, { body: '<result><resultCode>03</resultCode><resultMsg>NODATA_ERROR</resultMsg></result>' }), { code: '03', name: 'NODATA_ERROR' });
  assert.equal(errorCodeOf(trad, err, { body: '{"header":{"resultCode":"000","resultMsg":"OK"}}' }), null);
  assert.equal(errorCodeOf(trad, err, { body: '{"header":{"resultCode":"00"}}' }), null);
  assert.equal(errorCodeOf(trad, { kind: 'success' }, { body: '{"resultCode":"30"}' }), null);
  assert.equal(errorCodeOf({ style: 'odcloud' }, err, { body: '{"code":-4}' }), null);
  assert.equal(errorCodeOf(trad, err, null), null);
});

test('오류 코드: 실제로 받은 코드마다 페이지가 나오고, 받지 못한 코드는 페이지가 없다', () => {
  const t = buildTemp();
  try {
    build({ dataDir: t.dataDir, siteDir: t.siteDir });
    for (const code of ['01', '03', '10', '11', '12', '20', '30']) {
      const html = readFileSync(join(t.siteDir, 'errors', `${code}.html`), 'utf8');
      assert.ok(html.includes(`오류 코드 ${code}`) && html.includes('받은 날짜'), code);
      // 키 없음(20)은 키를 아예 안 보낸 요청이라 주소에 키 자리가 없다
      assert.equal(html.includes('serviceKey=***'), code !== '20', code);
    }
    assert.ok(!existsSync(join(t.siteDir, 'errors', '22.html')), '한도 초과는 받아 본 적이 없다');
    assert.ok(!existsSync(join(t.siteDir, 'errors', '00.html')));
    const pit = readFileSync(join(t.siteDir, 'pitfalls.html'), 'utf8');
    assert.ok(pit.includes('href="errors/30.html"') && !pit.includes('href="errors/22.html"'));
    assert.ok(readFileSync(join(t.siteDir, 'apis', 'holiday.html'), 'utf8').includes('href="../errors/30.html"'));
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('화면: 만원 단위 글자를 억·만으로 바꾸고, 실거래 표는 해제된 계약을 표시한다', () => {
  assert.equal(manwon('128,990'), '12억 8,990만 원');
  assert.equal(manwon('60,000'), '6억 원');
  assert.equal(manwon('9,500'), '9,500만 원');
  assert.equal(manwon(' '), '—');
  assert.equal(manwon('abc'), '—');
  const item = (o) => ({ aptNm: '가나', umdNm: '동', jibun: '30-6', buildYear: 2000, excluUseAr: 59.8547, floor: 5, dealYear: 2026, dealMonth: 3, dealDay: 7, dealAmount: '60,000', dealingGbn: '중개거래', cdealType: ' ', cdealDay: ' ', ...o });
  const html = renderDemo('trade-table', JSON.stringify({ response: { body: { items: { item: [item({}), item({ aptNm: '<b>x</b>', cdealType: 'O', cdealDay: '26.12.11' })] } } } }));
  assert.ok(html.includes('2026-03-07') && html.includes('59.85㎡') && html.includes('6억 원'));
  assert.equal((html.match(/해제 26\.12\.11/g) ?? []).length, 1);
  assert.ok(!html.includes('<b>x</b>'));
  // 1건이면 객체로 온다
  assert.ok(renderDemo('trade-table', JSON.stringify({ response: { body: { items: { item: item({}) } } } })).includes('가나'));
  assert.equal(renderDemo('trade-table', JSON.stringify({ response: { body: { items: '' } } })), null);
});

test('합친 사이트: 응답 모음과 상태판(status/)이 서로 잇고, 피드의 절대 주소에 /status 가 붙는다', () => {
  const t = buildTemp();
  try {
    const r = build({ dataDir: t.dataDir, siteDir: t.siteDir, configOverride: { siteUrl: 'https://example.github.io/gallery/' } });
    const read = (f) => readFileSync(join(t.siteDir, f), 'utf8');
    for (const f of ['status/index.html', 'status/feed.xml', 'status/status.json', 'status/posts/2026-ended-apis.html']) assert.ok(existsSync(join(t.siteDir, f)), f);
    const watched = JSON.parse(read('status/status.json')).apis;
    assert.equal(r.watched, watched.length);
    assert.ok(watched.length > 500);
    // 맨 위 목록: 상태판과 피드로 가는 길, API마다 상태 칩
    const index = read('index.html');
    assert.ok(index.includes(`href="status/index.html">API ${watched.length}개의 상태 보기`));
    assert.ok(index.includes('href="status/feed.xml"'));
    const statusIndex = read('status/index.html');
    for (const d of defs) {
      assert.ok(watched.some((w) => w.id === d.watchId), `${d.id} 의 watchId 가 감시 등록부에 있다`);
      assert.ok(existsSync(join(t.siteDir, 'status', 'api', `${d.watchId}.html`)), d.watchId);
      assert.ok(index.includes(`href="status/api/${d.watchId}.html"`), `목록 → ${d.watchId}`);
      // API 페이지 "상태" 구역 → 상태판의 그 API, 상태판 → 응답 모음
      const page = read(`apis/${d.id}.html`);
      assert.ok(page.includes(`href="../status/api/${d.watchId}.html"`), `${d.id} → 상태판`);
      assert.ok(page.includes('마지막 점검') || page.includes('아직 점검 기록이 없다'), d.id);
      assert.ok(statusIndex.includes(`href="../apis/${d.id}.html"`), `상태판 → ${d.id}`);
      assert.ok(read(`status/api/${d.watchId}.html`).includes(`href="../../apis/${d.id}.html"`), `${d.watchId} → ${d.id}`);
    }
    // 응답 모음 페이지가 없는 API에는 "실제 응답 보기"가 없다
    const other = watched.find((w) => !defs.some((d) => d.watchId === w.id));
    assert.ok(!read(`status/api/${other.id}.html`).includes('실제 응답 보기'));
    // 모든 페이지 머리말에서 두 쪽을 오간다
    for (const f of ['index.html', 'apis/holiday.html', 'about.html']) assert.ok(/<nav aria-label="주 메뉴">.*status\/index\.html/.test(read(f)), f);
    assert.ok(statusIndex.includes('<a href="../index.html">실제 응답 모음</a>'));
    // 피드: 링크가 사이트 주소 + /status 아래를 가리킨다
    const feed = read('status/feed.xml');
    assert.ok(feed.includes('<link rel="self" href="https://example.github.io/gallery/status/feed.xml"/>'));
    for (const m of feed.matchAll(/href="(https:\/\/example\.github\.io\/gallery\/[^"]*)"/g)) assert.ok(m[1].startsWith('https://example.github.io/gallery/status/'), m[1]);
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('만들기: 사이트 주소를 넣으면 sitemap 과 canonical 이 나온다', () => {
  const t = buildTemp();
  try {
    const r = build({ dataDir: t.dataDir, siteDir: t.siteDir, configOverride: { siteUrl: 'https://example.github.io/gallery/' } });
    const map = readFileSync(join(t.siteDir, 'sitemap.xml'), 'utf8');
    const pages = r.files.filter((f) => f.endsWith('.html'));
    assert.equal((map.match(/<loc>/g) ?? []).length, pages.length);
    assert.ok(map.includes('<loc>https://example.github.io/gallery/</loc>'));
    assert.ok(map.includes('<loc>https://example.github.io/gallery/apis/holiday.html</loc>'));
    assert.ok(map.includes('<loc>https://example.github.io/gallery/errors/30.html</loc>'));
    assert.ok(!map.includes('/raw/'));
    assert.match(readFileSync(join(t.siteDir, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/example\.github\.io\/gallery\/sitemap\.xml/);
    assert.ok(readFileSync(join(t.siteDir, 'apis', 'holiday.html'), 'utf8').includes('<link rel="canonical" href="https://example.github.io/gallery/apis/holiday.html">'));
    assert.ok(readFileSync(join(t.siteDir, 'index.html'), 'utf8').includes('<link rel="canonical" href="https://example.github.io/gallery/">'));
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('상태판: 응답 모음과 같은 머리말·밝게/어둡게·스타일을 쓰고, 사이트 주소가 있으면 canonical 을 적는다', () => {
  const t = buildTemp();
  try {
    build({ dataDir: t.dataDir, siteDir: t.siteDir, configOverride: { siteUrl: 'https://example.github.io/gallery' } });
    const read = (f) => readFileSync(join(t.siteDir, f), 'utf8');
    const config = JSON.parse(readFileSync(join(dirname(DATA_DIR), 'site.config.json'), 'utf8'));
    for (const [f, url] of [
      ['status/index.html', 'https://example.github.io/gallery/status/'],
      ['status/api/datagokr-holiday.html', 'https://example.github.io/gallery/status/api/datagokr-holiday.html'],
      ['status/posts/2026-ended-apis.html', 'https://example.github.io/gallery/status/posts/2026-ended-apis.html'],
    ]) {
      const html = read(f);
      assert.ok(html.includes(`<link rel="canonical" href="${url}">`), f);
      assert.ok(html.includes('data-theme-toggle') && html.includes("localStorage.getItem('theme')"), f);
      assert.ok(/<nav aria-label="주 메뉴">.*pitfalls\.html.*about\.html/.test(html), f);
      assert.ok(html.includes(`<a class="brand"`) && html.includes(`>${config.title}</a>`), `${f}: 머리말 제목이 site.config.json 과 같다`);
      assert.ok(html.includes('운영·후원하는 사이트가 아니다'), f);
    }
    assert.ok(read('status/index.html').includes('href="../assets/style.css"') && read('status/index.html').includes('src="../assets/app.js"'));
    assert.ok(read('status/api/datagokr-holiday.html').includes('href="../../assets/style.css"'));
  } finally { rmSync(t.dir, { recursive: true, force: true }); }
});

test('가리기: 휴대전화 번호는 가리고, 더 긴 숫자(법인등록번호 등) 안쪽은 건드리지 않는다', () => {
  assert.equal(maskPrivate('{"crno":"1101113892240","tel":"010-1234-5678","t2":"01098765432"}'), '{"crno":"1101113892240","tel":"010-****-****","t2":"010-****-****"}');
});

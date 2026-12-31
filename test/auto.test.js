// 자동 페이지(활용 순위 500위까지) 테스트. 네트워크를 쓰지 않는다. 포털 페이지는 작게 지어낸 것을 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parsePortalPage, swaggerOf, operationsOf, legacyOperation, specOf, licenseAllowed, unescapeTemplate } from '../src/auto/portal.js';
import { requestOf, candidateRequests, classify, queryOf, freshenToken } from '../src/auto/discover.js';
import { reasonOf, discoverOne, REASONS } from '../src/auto/catalog.js';
import { autoDef, autoPitfalls, maskFor, maskForBody, urlLooksLikeKey, observedTypes } from '../src/auto/defs.js';
import { maskPrivate } from '../src/scrub.js';
import { readFileSync } from 'node:fs';
import { loadAutoDefs } from '../src/auto/defs.js';
import { validateDef, buildRequest, expandTokens } from '../src/defs.js';
import { renderDemo, listOf } from '../src/demos.js';

const NOW = Date.parse('2026-12-21T03:00:00Z'); // 한국 시간 12-21 12:00

const swagger = {
  swagger: '2.0',
  host: 'apis.data.go.kr/1613000/RTMSDataSvcAptRent',
  basePath: '',
  schemes: ['https', 'http'],
  paths: { '/getRTMSDataSvcAptRent': { get: { operationId: 'getRTMSDataSvcAptRent', summary: '전월세' }, parameters: [{ name: 'LAWD_CD', required: true, in: 'query', description: '지역코드' }] } },
  swaggerOprtinVOs: [{
    oprtinUrl: 'https://rt.molit.go.kr/oasis/service/public/getRTMSDataSvcAptRent',
    gwSvcNm: 'getRTMSDataSvcAptRent', oprtinNm: '아파트 전월세 조회', oprtinDc: '지역과 월로 조회', operationId: 'getRTMSDataSvcAptRent',
    reqList: [
      { paramtrNm: 'serviceKey', paramtrDc: '인증키', paramtrBassValue: '인증키(URL Encode)', paramtrDivision: '필수' },
      { paramtrNm: 'LAWD_CD', paramtrDc: '지역코드 5자리', paramtrBassValue: '11110', paramtrDivision: '필수' },
      { paramtrNm: 'DEAL_YMD', paramtrDc: '계약월', paramtrBassValue: '201512', paramtrDivision: '필수' },
      { paramtrNm: 'numOfRows', paramtrDc: '건수', paramtrBassValue: '10', paramtrDivision: '옵션' },
    ],
    resList: [{ paramtrNm: 'header', paramtrDc: 'header', subParam: [{ paramtrNm: 'resultCode', paramtrDc: '결과코드' }] }, { paramtrNm: 'aptNm', paramtrDc: '단지명' }],
  }],
};
// 포털 페이지는 swaggerJson 을 템플릿 문자열로 넣는다. 그 안의 \n 은 \\n 으로 적혀 있다.
const swaggerText = JSON.stringify({ ...swagger, info: { description: '첫 줄\n둘째 줄' } }).replace(/\\/g, '\\\\');
const NEW_PAGE = `<html><head><title>국토교통부_아파트 전월세 실거래가 자료 | 공공데이터포털</title></head><body>
<div>분류체계 일반공공행정 - 일반행정 제공기관 국토교통부 관리부서명 부동산</div>
<div>API 유형 REST 데이터 포맷 XML 공간범위 - 키워드 실거래가,전월세 활용신청 수 18,160 등록일 2024-01-25 수정일 2026-07-29 이용 조건</div>
<div>비용부과유무 무료 업데이트 주기 실시간 이용허락범위 이용허락범위 제한 없음 심의유형 개발단계 : 자동승인 / 운영단계 : 자동승인 트래픽 개발계정 : 10,000 참고문서</div>
<script>if(tyDetailCode == 'PRDE02') { const swaggerUrl = ''; const swaggerJson = \`${swaggerText}\`; const publicDataPk = '1'; }</script>
<script type="application/ld+json">{"dateModified":"2026-07-29"}</script></body></html>`;

const LEGACY_PAGE = `<html><head><title>한국천문연구원_특일 정보 | 공공데이터포털</title></head><body>
<div>이용허락범위 공공저작물 : 출처표시 (제 1유형) 심의유형 개발단계 : 자동승인</div>
<select id="open_api_detail_select"><option value="1"> 기념일 정보 조회 </option><option value="2"> 공휴일 정보 조회 </option></select>
<script>const swaggerJson = \`\`;</script>
<div id="apiDetailFunctionDiv">연, 월별로 기념일 정보를 제공<div>요청주소 https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getAnniversaryInfo</div>
<table><tr><th>항목명(국문)</th><th>항목명(영문)</th><th>항목크기</th><th>항목구분</th><th>샘플데이터</th><th>항목설명</th></tr>
<tr><td>서비스키</td><td>ServiceKey</td><td>4</td><td>필</td><td>-</td><td>인증키</td></tr>
<tr><td>연</td><td>solYear</td><td>4</td><td>필</td><td>2019</td><td>연</td></tr>
<tr><td>월</td><td>solMonth</td><td>2</td><td>옵</td><td>02</td><td>월</td></tr></table>
<table><tr><th>항목명(국문)</th><th>항목명(영문)</th><th>항목크기</th><th>항목구분</th><th>샘플데이터</th><th>항목설명</th></tr>
<tr><td>날짜</td><td>locdate</td><td>8</td><td>필</td><td>20190228</td><td>날짜</td></tr></table>
</div><script>var x = 1;</script></body></html>`;

// ---------- 포털 페이지 읽기 ----------
test('포털: 기본 정보와 이용허락범위를 읽는다', () => {
  const { meta } = parsePortalPage(NEW_PAGE);
  assert.equal(meta.title, '국토교통부_아파트 전월세 실거래가 자료');
  assert.equal(meta.provider, '국토교통부');
  assert.equal(meta.classification, '일반공공행정 - 일반행정');
  assert.equal(meta.license, '제한 없음');
  assert.equal(meta.applyCount, 18160);
  assert.equal(meta.modifiedAt, '2026-07-29');
  assert.equal(parsePortalPage(LEGACY_PAGE).meta.license, '공공저작물 : 출처표시 (제 1유형)');
});

test('포털: 실을 수 있는 이용허락범위는 "제한 없음"과 공공누리 제1유형뿐이다', () => {
  assert.ok(licenseAllowed('제한 없음'));
  assert.ok(licenseAllowed('공공저작물 : 출처표시 (제 1유형)'));
  for (const l of ['공공저작물 : 출처표시, 상업적 이용금지 (제 2유형)', '공공저작물 : 출처표시, 변경금지 (제 3유형)', '공공저작물 : 출처표시, 상업적 이용금지, 변경금지 (제 4유형)', '제2유형 : 출처표시 + 상업적 이용금지 ...', null, '']) assert.ok(!licenseAllowed(l), String(l));
});

test('포털: 템플릿 문자열 속 명세를 eval 없이 읽고, 게이트웨이 주소로 기능을 만든다', () => {
  assert.equal(unescapeTemplate('a\\\\nb\\`c'), 'a\\nb`c');
  const sw = swaggerOf(NEW_PAGE);
  assert.equal(sw.info.description, '첫 줄\n둘째 줄');
  const [op] = operationsOf(sw);
  // 내부 주소(rt.molit.go.kr)가 아니라 게이트웨이 + gwSvcNm
  assert.equal(op.url, 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent');
  assert.equal(op.name, '아파트 전월세 조회');
  assert.deepEqual(op.params.map((p) => [p.name, p.required, p.example]), [['serviceKey', true, '인증키(URL Encode)'], ['LAWD_CD', true, '11110'], ['DEAL_YMD', true, '201512'], ['numOfRows', false, '10']]);
  assert.deepEqual(op.fields.map((f) => f.path), ['header', 'header.resultCode', 'aptNm']);
  assert.equal(swaggerOf('<script>const swaggerJson = ``;</script>'), null);
});

test('포털: 명세가 없는 예전 페이지는 첫 기능의 표를 읽는다', () => {
  const op = legacyOperation(LEGACY_PAGE);
  assert.equal(op.url, 'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getAnniversaryInfo');
  assert.equal(op.name, '기념일 정보 조회');
  assert.deepEqual(op.params.map((p) => [p.name, p.required, p.example]), [['ServiceKey', true, null], ['solYear', true, '2019'], ['solMonth', false, '02']]);
  assert.deepEqual(op.fields.map((f) => f.name), ['locdate']);
  assert.equal(specOf(LEGACY_PAGE).source, 'legacy');
  assert.equal(specOf(NEW_PAGE).source, 'swagger');
  assert.equal(specOf('<html><script>const swaggerUrl = \'https://infuser.odcloud.kr/api/x\'; const swaggerJson = ``;</script></html>').source, 'odcloud');
});

// ---------- 요청 만들기와 판정 ----------
test('요청: 키 자리와 형식 변수를 다루고, 오래된 날짜는 "최근 날짜" 표시로 바꾼다', () => {
  const [op] = operationsOf(swagger);
  const r = requestOf(op, { now: NOW });
  assert.equal(r.keyParam, 'serviceKey');
  assert.deepEqual(r.params, [['LAWD_CD', '11110'], ['DEAL_YMD', '201512'], ['numOfRows', '3'], ['_type', 'json']]);
  assert.deepEqual(requestOf(op, { fresh: true }).params.find(([k]) => k === 'DEAL_YMD'), ['DEAL_YMD', '{ym-1}']);
  assert.deepEqual(requestOf(op, { requiredOnly: true }).params.map(([k]) => k), ['LAWD_CD', 'DEAL_YMD', 'numOfRows', '_type']);
  assert.equal(requestOf(op, { mode: 'xml' }).params.some(([k]) => k === '_type'), false);
  assert.equal(freshenToken('20190228'), '{today-1}');
  assert.equal(freshenToken('2019-02-28'), '{isodate-1}');
  assert.equal(freshenToken('11110'), null);
  assert.equal(expandTokens('{isodate-1}', new Date(NOW)), '2026-12-20');
  // 같은 요청은 한 번만 시도한다
  const c = candidateRequests(op, { now: NOW });
  assert.equal(new Set(c.map((x) => JSON.stringify(x))).size, c.length);
  // 키는 맨 앞, 날짜 표시는 부를 때 바뀐다
  const url = queryOf({ ...r, params: [['DEAL_YMD', '{ym-1}']] }, 'ENC%2BKEY', NOW);
  assert.equal(url, 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent?serviceKey=ENC%2BKEY&DEAL_YMD=202611');
});

test('판정: 정상·0건·오류·키 오류·형식 오류를 가른다', () => {
  const ok = '{"response":{"header":{"resultCode":"000","resultMsg":"OK"},"body":{"items":{"item":[{"a":1}]},"totalCount":3}}}';
  assert.equal(classify(200, 'application/json', ok).kind, 'success');
  assert.equal(classify(200, '', '{"response":{"header":{"resultCode":"00"},"body":{"items":"","totalCount":0}}}').kind, 'empty');
  assert.equal(classify(200, '', '<response><header><resultCode>11</resultCode><resultMsg>NO_MANDATORY</resultMsg></header></response>').kind, 'error');
  assert.equal(classify(403, '', '{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"errMsg":"SERVICE_KEY_IS_NOT_REGISTERED_ERROR","returnReasonCode":"30"}}}').kind, 'key');
  assert.equal(classify(200, 'text/html', '<!doctype html><html></html>').kind, 'bad-format');
  // 앞에 글자가 붙은 정상 코드(메시지가 정상일 때만)
  assert.equal(classify(200, '', '{"header":{"resultCode":"K0","resultMsg":"NORMAL_SERVICE"},"body":{"items":[{"a":1}]}}').kind, 'success');
  assert.equal(classify(200, '', '{"header":{"resultCode":"K1","resultMsg":"ERROR"},"body":{"items":[{"a":1}]}}').kind, 'error');
});

test('카탈로그: 못 실은 이유를 고르고, 이용 조건·문서 없음은 부르지 않는다', async () => {
  assert.equal(reasonOf([{ kind: 'error', code: '12' }, { kind: 'http', code: '12' }]), 'service');
  assert.equal(reasonOf([{ kind: 'empty', code: '00' }, { kind: 'error', code: '04' }]), 'params');
  assert.equal(reasonOf([{ kind: 'error', code: '04' }, { kind: 'net' }]), 'backend');
  assert.equal(reasonOf([{ kind: 'error', code: '20' }]), 'denied');
  for (const k of ['service', 'params', 'backend', 'denied', 'license', 'key', 'key-like-url', 'fetch-failed']) assert.ok(REASONS[k], k);
  let calls = 0;
  const call = async () => { calls++; return { kind: 'success', format: 'json', body: '{}' }; };
  const entry = { id: 'datagokr-1', portalId: 1, name: 'x' };
  const lic = await discoverOne({ entry, rank: 1, html: NEW_PAGE.replace('이용허락범위 이용허락범위 제한 없음', '이용허락범위 이용허락범위 공공저작물 : 출처표시, 변경금지 (제 3유형)'), call, pause: 0 });
  // 이용 조건(제2~4유형)도 불러 보지만 상태는 license 로 남고, 값은 나중에 지운다(구조만 싣는다)
  assert.equal(lic.status, 'license');
  assert.equal(lic.shapeOk, true);
  assert.equal(calls, 1);
  calls = 0;
  const ok = await discoverOne({ entry, rank: 1, html: NEW_PAGE, call, now: NOW, pause: 0 });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.format, 'json');
  assert.equal(calls, 1);
  // 처음엔 0건, 최근 날짜로 바꾸니 데이터: 날짜 표시가 기록된다
  let n = 0;
  const later = await discoverOne({ entry, rank: 1, html: NEW_PAGE, now: NOW, pause: 0, call: async () => (n++ ? { kind: 'success', format: 'json', body: '{}' } : { kind: 'empty', code: '000', body: '{}' }) });
  assert.deepEqual(later.query.find(([k]) => k === 'DEAL_YMD'), ['DEAL_YMD', '{ym-1}']);
  assert.equal(later.tries[0].kind, 'empty');
  // 키 오류면 더 부르지 않는다
  let k = 0;
  const key = await discoverOne({ entry, rank: 1, html: NEW_PAGE, now: NOW, pause: 0, call: async () => { k++; return { kind: 'key', code: '30' }; } });
  assert.equal(key.status, 'key');
  assert.equal(k, 1);
});

// ---------- 정의, 가리기, 함정 ----------
function catalogEntry(over = {}) {
  const [op] = operationsOf(swagger);
  return {
    rank: 7, portalId: 15126474, watchId: 'datagokr-15126474', curated: null, title: '국토교통부_아파트 전월세 실거래가 자료', provider: '국토교통부',
    classification: '일반공공행정 - 일반행정', keywords: '전월세', applyCount: 18160, license: '제한 없음', approval: '자동승인', traffic: '10,000', updateCycle: '실시간',
    checkedAt: '2026-12-21', status: 'ok', opIndex: 0, opsCount: 1, keyParam: 'serviceKey', formatParam: '_type', format: 'json',
    op: { ...op, params: op.params.map((p) => ({ ...p, example: p.example == null ? null : String(p.example) })) },
    query: [['LAWD_CD', '11110'], ['DEAL_YMD', '{ym-1}'], ['numOfRows', '3'], ['_type', 'json']],
    tries: [{ kind: 'empty', code: '000' }, { kind: 'success' }],
    ...over,
  };
}

test('정의: 카탈로그 항목을 검사를 통과하는 정의로 바꾸고, 실리지 않은 것은 만들지 않는다', () => {
  const d = autoDef(catalogEntry());
  assert.deepEqual(validateDef(d), []);
  assert.equal(d.id, '15126474');
  assert.equal(d.name, '아파트 전월세 실거래가 자료');
  assert.equal(d.category, '일반공공행정');
  assert.deepEqual(d.samples.map((s) => s.id), ['ok', 'ok-single', 'ok-xml', 'bad-key']);
  assert.deepEqual(d.samples.filter((s) => s.optional).map((s) => s.id), ['ok-single', 'ok-xml']);
  const req = buildRequest(d, d.samples[0], { key: 'K', now: new Date(NOW) });
  assert.ok(req.url.includes('DEAL_YMD=202611') && req.maskedUrl.startsWith(`${d.request.url}?serviceKey=***`));
  assert.ok(!buildRequest(d, d.samples[2], { now: new Date(NOW) }).url.includes('_type'));
  // 데이터를 못 받은 것은 문서 페이지: 문서 예시 값으로 부른 응답과 틀린 키 응답을 싣는다
  const doc = autoDef(catalogEntry({ status: 'params' }));
  assert.equal(doc.kind, 'doc');
  assert.equal(doc.reason, 'params');
  assert.deepEqual(doc.samples.map((s) => s.id), ['attempt', 'bad-key']);
  assert.deepEqual(validateDef(doc), []);
  // 이용 조건 제2~4유형은 구조만
  const shape = autoDef(catalogEntry({ status: 'license', shapeOk: true }));
  assert.equal(shape.kind, 'shape');
  assert.equal(shape.skeleton, true);
  assert.deepEqual(validateDef(shape), []);
  assert.equal(autoDef(catalogEntry({ curated: 'apt-trade' })), null);
  const longUrl = 'https://apis.data.go.kr/1613000/ApHusMntMngHistInfoOfferServiceV3/getOutHousSbrsMntncHistInfoSearchV3';
  assert.ok(urlLooksLikeKey(longUrl));
  // 주소가 키처럼 보이면 부르지 않고 주소·코드를 싣지 않는 문서 페이지
  const hidden = autoDef(catalogEntry({ op: { ...catalogEntry().op, url: longUrl } }));
  assert.equal(hidden.hideRequest, true);
  assert.equal(hidden.kind, 'doc');
  assert.deepEqual(hidden.samples, []);
  assert.deepEqual(validateDef(hidden), []);
  // 보이지 않는 글자가 섞인 주소
  assert.equal(autoDef(catalogEntry({ op: { ...catalogEntry().op, url: 'https://apis.data.go.kr/1160100/\uFEFFservice/X/getY' } })).request.url, 'https://apis.data.go.kr/1160100/service/X/getY');
  // 변수 값이 80자짜리 암호화 번호인 요청도 싣지 않는다(정의 검사와 유출 검사에 걸린다)
  const yk = autoDef(catalogEntry({ query: [...catalogEntry().query, ['ykiho', 'JDQ4MTYyMiM1MSMkMSMkMCMkODkkMzgxMzUxIzIxIyQxIyQ3IyQ2MiQ0NjEwMDIjNjEjJDEjJDgjJDgz']] }));
  assert.equal(yk.hideRequest, true);
  assert.ok(yk.request.params.every((p) => p.example === undefined), '주소를 싣지 않는 페이지는 예시 값도 싣지 않는다');
  assert.deepEqual(validateDef(yk), []);
  // 퍼센트 인코딩된 채 적힌 한국어 예시는 풀어서 쓴다(키처럼 보이지 않게)
  const kw = autoDef(catalogEntry({ query: [...catalogEntry().query, ['keyword', '%EC%84%9C%EC%9A%B8%ED%8A%B9%EB%B3%84%EC%8B%9C%EC%84%9C%EC%9A%B8']] }));
  assert.equal(kw.hideRequest, false);
  assert.equal(kw.request.params.find((p) => p.name === 'keyword').example, '서울특별시서울');
});

test('가리기: 연락처·사람 이름 필드, 공매 API의 주소, 값이 키처럼 생긴 필드를 찾는다', () => {
  assert.deepEqual(maskFor([{ name: 'telno', desc: '전화번호' }, { name: 'rprsvNm', desc: '대표자명' }, { name: 'faxNo', desc: '' }, { name: 'aptNm', desc: '단지명' }, { name: 'addr', desc: '주소' }]), ['faxNo', 'rprsvNm', 'telno']);
  assert.deepEqual(maskFor([{ name: 'cltrNm', desc: '물건명' }, { name: 'addr', desc: '소재지 주소' }], '캠코 공매 물건'), ['addr:3', 'cltrNm:3']);
  const ykiho = 'JDQ4MTYyMiM1MSMkMSMkMCMkODkkMzgxMzUxIzIxIyQxIyQ3IyQ2MiQ0NjEwMDIjNjEjJDEjJDgjJDgz';
  assert.ok(ykiho.length >= 80);
  assert.deepEqual(maskForBody(`{"yadmNm":"약국","ykiho":"${ykiho}","hpTelNo":"02-1234-5678"}`), ['hpTelNo', 'ykiho']);
  assert.deepEqual(maskForBody(`<item><ykiho>${ykiho}</ykiho><telno>02</telno></item>`), ['telno', 'ykiho']);
  // 이름 끝이 Tel·Tel1·Tlno·Fxno 인 필드(담당자 전화 clerkTel, 대표전화 dutyTel1, 기업 전화·팩스 enpTlno·enpFxno)
  assert.deepEqual(maskForBody('{"clerkTel":"1","dutyTel1":"2","enpTlno":"3","enpFxno":"4","cmpnyFxnum":"7","hotelNm":"5","title":"6"}'), ['clerkTel', 'cmpnyFxnum', 'dutyTel1', 'enpFxno', 'enpTlno']);
});

const snap = (body, over = {}) => ({ body: typeof body === 'string' ? body : JSON.stringify(body), status: 200, fetchedAt: '2026-12-21T03:00:00Z', contentType: 'application/json', request: { url: 'https://x/?serviceKey=***&_type=json' }, ...over });

test('함정: 받은 응답에서만 찾고, 찾은 근거를 적는다', () => {
  const d = autoDef(catalogEntry());
  const items = [{ aptNm: '가', deposit: '12,000', floor: '5', dong: ' ', jibun: 82 }, { aptNm: '나', deposit: '9,000', floor: '7', dong: ' ', jibun: '30-6' }];
  const snaps = new Map([
    ['ok', snap({ response: { header: { resultCode: '000', resultMsg: 'OK' }, body: { items: { item: items }, totalCount: 2 } } }, { contentType: 'text/xml;charset=utf-8' })],
    ['ok-single', snap({ response: { header: { resultCode: '000' }, body: { items: { item: items[0] } } } })],
    ['bad-key', snap('{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"returnReasonCode":"30"}}}', { status: 200 })],
  ]);
  const p = autoPitfalls(d, snaps);
  const titles = p.map((x) => x.title);
  for (const t of ['정상 코드가 "00"이 아니라 "000"다', '숫자 값이 글자로 온다', '쉼표가 든 숫자가 온다', '값이 없으면 빈 칸 한 글자(" ")로 오는 필드가 있다', '같은 필드의 타입이 줄마다 다르다', '1건이면 배열이 아니라 객체로 온다', '본문은 JSON인데 콘텐츠 형식 머리말은 XML·HTML이다', '키가 틀려도 HTTP 200이다', '포털 문서의 예시 값으로는 데이터가 오지 않았다']) {
    assert.ok(titles.includes(t), t);
  }
  assert.ok(p.every((x) => x.source === '실제 호출' && x.evidence.length > 5));
  assert.match(p.find((x) => x.title.startsWith('숫자 값')).body, /floor/);
  assert.match(p.find((x) => x.title.startsWith('포털 문서의 예시')).body, /최근 날짜/);
  // 깨끗한 응답에서는 함정을 지어내지 않는다
  const clean = new Map([['ok', snap({ response: { header: { resultCode: '00' }, body: { items: { item: [{ aptNm: '가', n: 1 }, { aptNm: '나', n: 2 }] } } } })]]);
  assert.deepEqual(autoPitfalls({ ...d, discovery: { ...d.discovery, tries: 1 } }, clean), []);
  assert.deepEqual([...observedTypes(snaps).get('jibun')].sort(), ['number', 'string']);
});

test('활용 예: 표준이 아닌 모양에서도 목록을 꺼내 표로 그리고, 글자는 이스케이프한다', () => {
  assert.equal(listOf({ data: [{ a: 1 }, { a: 2 }] }).length, 2);
  assert.equal(listOf({ Svc: [{ head: [{ n: 1 }] }, { row: [{ a: 1 }, { a: 2 }, { a: 3 }] }] }).length, 3);
  const html = renderDemo('auto-table', JSON.stringify({ items: [{ name: '<b>x</b>', n: 1, nested: { a: 1 } }] }));
  assert.ok(html.includes('&lt;b&gt;') && !html.includes('<b>x</b>'));
  assert.ok(html.includes('<th>name</th>') && !html.includes('<th>nested</th>'));
  assert.equal(renderDemo('auto-table', '{"items":[]}'), null);
  // XML 응답도 <item> 묶음을 표로 편다
  const xml = renderDemo('auto-table', '<response><header><resultCode>00</resultCode></header><body><items><item><statNm>A&amp;B 충전소</statNm><addr>서울</addr></item><item><statNm>C</statNm><addr>부산</addr></item></items></body></response>');
  assert.ok(xml.includes('<th>statNm</th>') && xml.includes('A&amp;B 충전소') && xml.includes('부산'));
  // 객체 하나로 오는 상세 조회
  assert.ok(renderDemo('auto-table', JSON.stringify({ response: { header: { resultCode: '00' }, body: { item: { a: '1', b: '2', c: '3' } } } })).includes('<th>a</th>'));
});

test('카탈로그: 순위는 등록부 순서가 아니라 활용신청 수 순이다', async () => {
  const { rankByApplyCount } = await import('../src/auto/catalog.js');
  const r = rankByApplyCount([{ portalId: 1, applyCount: 4707 }, { portalId: 2, applyCount: 51436 }, { portalId: 3, applyCount: null }, { portalId: 4, applyCount: 84035 }]);
  assert.deepEqual(r.map((e) => [e.portalId, e.rank]), [[4, 1], [2, 2], [1, 3], [3, 4]]);
});

test('구조만: 이용 조건 제2~4유형 응답은 값을 지우고 필드 이름·타입과 봉투만 남긴다', async () => {
  const { skeleton } = await import('../src/auto/defs.js');
  const j = JSON.parse(skeleton(JSON.stringify({ response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items: { item: [{ isinCd: 'KR7005930003', stck: 1234, ok: true, empty: '' }] }, totalCount: 9 } } })));
  assert.deepEqual(j.response.header, { resultCode: '00', resultMsg: 'NORMAL SERVICE.' });
  assert.deepEqual(j.response.body.items.item[0], { isinCd: '…', stck: 0, ok: true, empty: '' });
  assert.equal(j.response.body.totalCount, 9);
  assert.equal(skeleton('<r><resultCode>00</resultCode><item><isinCd>KR7005930003</isinCd><n> </n></item></r>'), '<r><resultCode>00</resultCode><item><isinCd>…</isinCd><n> </n></item></r>');
  assert.ok(!skeleton('{"a":"KR7005930003"}').includes('KR7'));
});

test('가리기: CDATA로 감싼 값도 가리고, 개찰결과의 업체 이름과 사업자등록번호는 저장된 응답에 없다', () => {
  assert.equal(maskPrivate('<nm><![CDATA[가나(주)]]> </nm><nm><![CDATA[]]></nm><t><![CDATA[다]]></t>', ['nm']), '<nm><![CDATA[(가림)]]> </nm><nm><![CDATA[]]></nm><t><![CDATA[다]]></t>');
  assert.equal(maskPrivate('<nm><![CDATA[서울 마포구 성산동 27]]></nm>', ['nm:3']), '<nm><![CDATA[서울 마포구 성산동 (이하 가림)]]></nm>');
  const def = loadAutoDefs().find((d) => d.id === '15159014');
  assert.ok(def.mask.includes('tndrVndrNm') && def.mask.includes('taxregno'));
  for (const id of ['ok', 'ok-single']) {
    const { body } = JSON.parse(readFileSync(new URL(`../data/15159014/${id}.json`, import.meta.url), 'utf8'));
    for (const [, v] of body.matchAll(/<(?:tndrVndrNm|taxregno)>([^/]*)<\//g)) assert.match(v, /\(가림\)/);
  }
});

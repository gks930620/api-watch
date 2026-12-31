// 카탈로그(auto/catalog.json)의 "실린" 항목을 응답 모음의 API 정의 모양으로 바꾼다.
// 손으로 쓴 정의(apis/*.json)와 같은 화면 틀(src/pages.js)로 그려지고, 같은 응답 받기(src/fetch.js)로 샘플을 받는다.
// 함정은 받은 응답에서 기계적으로 찾은 것만 적는다(autoPitfalls). 짐작은 적지 않는다.
import { loadCatalog } from './catalog.js';
import { listOf } from '../demos.js';
import { findLeaks as looksLikeKey } from '../watch/redact.js';
import { decodeExample } from './discover.js';

/** 전화·팩스·메일처럼 사람에게 닿는 값, 사람 이름일 수 있는 값의 필드. 값을 통째로 가린다. */
const CONTACT_NAME = /(^|_)(tel|telno|phone|phon|fax|faxno|hp|hpno|mobile|cel|email|e_?mail|mail)(no|num|number)?($|_)|telno|phoneno|faxno|email|(tel|tlno|fax|phone|phon)(no|num)?\d*$|fx(no|num)\d*$/i;
const CONTACT_DESC = /전화|연락처|팩스|휴대|핸드폰|이메일|메일\s*주소|e-?mail/i;
const PERSON_NAME = /(^|_)(ceo|rprsv|rprsvnm|rprsntv|reprsnt|owner|chrgr|mngr|manager|prsdnt|rprs(?!nt(?!v|nm|er))|ceonm|rprsntvnm)|(ceo|ofcl|chrgr|rprsv|rprsntv|mngr)_?(nm|name)$|corp_?list$|opengCorpInfo$/i;
const PERSON_DESC = /대표자|대표이사|성명|담당자|원장명|의사명|약사명|작성자|신청인|소유자|관리자명|책임자|사람\s*이름/;
/** 공매·압류처럼 개인 재산이 드러날 수 있는 API에서는 주소·물건 이름을 앞 세 낱말만 남긴다. */
const SEIZED = /공매|압류|체납|경매|온비드/;
const ADDRESS_DESC = /주소|소재지|물건명|지번/;

/** 규칙에 걸리지 않지만 사용자가 가리기로 정한 필드. 포털 번호 → 필드 이름 */
export const EXTRA_MASK = {
  15159014: ['tndrVndrNm', 'taxregno'], // 한국토지주택공사 개찰결과: 입찰 업체 이름, 사업자등록번호 (2026-12-27)
  // 통신판매사업자: 개인사업자의 상호, 사업자등록번호, 주소, 쇼핑몰 주소 (2026-12-27)
  15125362: ['ntrp_nm', 'brno', 'hmpg'], // 창업기업 확인서: 업체 이름, 번호, 홈페이지
  15126311: ['bzmnNm', 'brno', 'rnAddr', 'lctnAddr', 'lctnRnAddr', 'domnCn'],
  15126315: ['bzmnNm', 'brno', 'rnAddr', 'lctnAddr', 'lctnRnAddr', 'domnCn'],
  15059597: ['sthdFnm'], // 지배구조정보: 주주 이름
  15040587: ['krName', 'cnName'], // 선거공약: 후보자 이름
  // 아래는 2026-12-27에 저장된 응답의 값을 훑어 찾은 것
  15056898: ['farmNm', 'farmAddr', 'farmNo'], // 쇠고기이력: 농장 이름 칸에 농장주 이름이 온다
  15058923: ['farmAddr', 'farmNm', 'farmerNm', 'farmUniqueNo'], // 축산물통합이력: 농장
  15061362: ['ncrGsKname', 'ncrMasterNum', 'ncrGsAddr'], // 건설업체: 개인사업자의 상호, 사업자등록번호(이름이 다른 칸), 주소
  15058480: ['lcNm:3', 'pnu'], // 개발행위허가: 허가 받은 땅의 지번
  15043184: ['enpRprFnm'], 15043232: ['enpRprFnm'], // 기업·금융회사 대표자
  15059649: ['otdrFnm', 'otdrCrrCtt', 'otdrNowOcptNm'], // 공시: 사외이사 이름과 경력
  15091886: ['smerNm'], // 기업집단 동일인
  15042355: ['professor'], // K-MOOC 강의자
  15000908: ['birthday', 'age', 'addr', 'edu', 'career1', 'career2'], // 후보자: 이름을 가려도 알아볼 수 있는 칸
  15000864: ['birthday', 'age', 'addr', 'edu', 'career1', 'career2'], // 당선인
  15056828: ['birthday', 'age'], // 기수 생년월일
  15155058: ['MNG_INST_NM'], // 공중화장실: 관리기관 칸에 사람 이름이 온다
  15157247: ['locVntyPscdCont', 'utlzPscdCont', 'icdlCdtnCont', 'pytnMtrsCont', 'purrQlfcCont'], // 온비드 물건상세: 압류재산의 위치와 현황 설명
};

/** 행정안전부 인허가 업소(음식점, 숙박, 민박, 미용실 등): 대부분 개인사업자다. 상호·주소·좌표를 가린다. */
const LICENSED_SHOP = /\/1741000\/\w+\/(history|info)$/;
const SHOP_FIELDS = ['BPLC_NM', 'LOTNO_ADDR', 'ROAD_NM_ADDR', 'CRD_INFO_X', 'CRD_INFO_Y'];
/** 한국마사회: 마주, 기수, 조교사, 생산자 이름(한글·영문) */
const RACING_FIELDS = ['owName', 'owNameEn', 'jkName', 'jkNameEn', 'trName', 'trNameEn', 'brNm', 'brPoNm'];
/** 온비드: 필지 번호, 사진 주소, 물건 이름(앞 세 낱말만) */
const ONBID_FIELDS = ['onbidPbancNm:3', 'urlAdr', 'lrmUrlAdrList', 'ltnoPnu', 'rdnmPnu', 'thnlImgUrlAdr', 'prptNm:3', 'mvastCmdtyNm:3', 'zadrNm:3', 'dtlCltrNm:3'];

/** 설명에 '번호', '휴대'가 있어도 개인정보가 아닌 칸: 쪽 번호, 금액·건수 통계 */
const NOT_PERSONAL = /^(pageNo|numOfRows|totalCount)$|_(amt|cnt)$/i;

/** 필드 이름·설명으로 가릴 필드 목록(정의의 mask 모양)을 만든다. */
export function maskFor(fields = [], context = '') {
  const out = new Set();
  for (const f of fields) {
    const name = String(f.name ?? '');
    const desc = String(f.desc ?? '');
    if (!name || !/^[A-Za-z_][\w]*$/.test(name) || NOT_PERSONAL.test(name)) continue;
    if (CONTACT_NAME.test(name) || CONTACT_DESC.test(desc) || PERSON_NAME.test(name) || PERSON_DESC.test(desc)) out.add(name);
    else if (SEIZED.test(context) && ADDRESS_DESC.test(desc)) out.add(`${name}:3`);
  }
  return [...out].sort();
}

/** 사업자등록번호 필드. 가운데 두 자리가 01~79, 90~99면 개인사업자다(81~88 법인, 80·82·89 단체·기타). */
const BIZ_NO = /["<](\w*(?:bizno|bizrno|brno|bzno|bizregno|taxregno|bsnmno)\w*)(?:"\s*:\s*"?|"?>)\s*(?:<!\[CDATA\[)?(?:\d{3}-?(\d{2})-?\d{5}(?!\d)|\(가림\))/gi;
const BIZ_NAME = /^(entp_?n(a)?me?|entrps(_?nm)?|corp_?nm|bzmn_?nm|bplc_?nm|cmpny_?nm|cmpnm|conm|bidwinnr_?nm|\w*vndr_?nm|\w*corp_?nm|ntrp_?nm|frcs_?nm)$/i;
/**
 * 응답에 개인사업자의 사업자등록번호가 하나라도 있으면, 번호와 상호·주소 필드를 통째로 가린다(사용자 결정 2026-12-27).
 * 같은 응답의 법인 것도 같이 가려진다.
 */
export function soleProprietorFields(body) {
  const text = String(body ?? '');
  const numbers = new Set();
  let sole = false;
  for (const m of text.matchAll(BIZ_NO)) {
    numbers.add(m[1]);
    // 이미 가려진 번호는 전에 개인으로 판정한 것이다. 상호·주소도 같이 가린다.
    if (m[2] === undefined) { sole = true; continue; }
    const mid = Number(m[2]);
    if ((mid >= 1 && mid <= 79) || mid >= 90) sole = true;
  }
  if (!sole) return [];
  const names = new Set([...text.matchAll(/"([A-Za-z_]\w*)"\s*:|<([A-Za-z_]\w*)>| name="([A-Za-z_]\w*)"/g)].map((m) => m[1] ?? m[2] ?? m[3]));
  return [...numbers, ...[...names].filter((n) => BIZ_NAME.test(n) || /addr|adres|adrs|^(lat|lot|lon|lng|latitude|longitude)$/i.test(n))];
}

/**
 * 응답 본문으로 가릴 필드를 더 찾는다. 문서에 없는 필드를 위한 것.
 * - 이름이 연락처·사람 이름 꼴인 필드
 * - 값이 키처럼 보이는 필드(80자 넘는 영문·숫자 덩어리, 예: 건강보험심사평가원의 암호화된 기관 번호 ykiho).
 *   키 유출 검사(src/watch/redact.js)를 느슨하게 하지 않고 통과시키려고 값을 가린다.
 * - 개인사업자의 번호·상호·주소(soleProprietorFields)
 */
export function maskForBody(body) {
  const text = String(body ?? '');
  const names = new Set([...text.matchAll(/"([A-Za-z_][\w]*)"\s*:|<([A-Za-z_][\w]*)>| name="([A-Za-z_][\w]*)"/g)].map((m) => m[1] ?? m[2] ?? m[3]));
  const out = [...names].filter((n) => CONTACT_NAME.test(n) || PERSON_NAME.test(n));
  out.push(...soleProprietorFields(text));
  for (const m of text.matchAll(/"([A-Za-z_][\w]*)"\s*:\s*"([^"]{80,})"|<([A-Za-z_][\w]*)>([^<]{80,})</g)) {
    const name = m[1] ?? m[3];
    if (looksLikeKey(m[2] ?? m[4]).length) out.push(name);
  }
  return [...new Set(out)].sort();
}

/** 키 유출 검사(src/watch/redact.js)에 키처럼 보이는 덩어리를 "(가림)"으로 바꾼다. 응답 본문에만 쓴다. */
export function maskKeyLike(text) {
  let s = String(text ?? '');
  for (const f of looksLikeKey(s).sort((a, b) => b.index - a.index)) {
    const m = /^(?:[A-Za-z0-9+\/]|%2[BbFf]|%252[BbFf]){80,}(?:={1,2}|(?:%3[Dd]|%253[Dd]){1,2})?/.exec(s.slice(f.index)) ?? /^[0-9a-fA-F]{64}/.exec(s.slice(f.index));
    if (m) s = s.slice(0, f.index) + '(가림)' + s.slice(f.index + m[0].length);
  }
  return s;
}

/** 요청 주소 자체가 키 유출 검사에 걸리는지(서비스 이름이 아주 긴 주소). 걸리면 싣지 않는다. */
export function urlLooksLikeKey(url) {
  return looksLikeKey(String(url ?? '')).length > 0;
}

/** 카탈로그 항목의 요청(주소나 변수 값)이 키처럼 보이는지. 정의 검사(키처럼 긴 예시 값 거부)와 같은 기준도 함께 본다. */
export function requestLooksLikeKey(e) {
  // 휴대전화 번호 꼴 값(품목번호 0101… 같은 것)도 개인정보 검사에 걸리므로 같은 쪽으로 둔다.
  return urlLooksLikeKey(e?.op?.url) || (e?.query ?? []).map(([, v]) => decodeExample(String(v))).some((v) => looksLikeKey(v).length > 0 || /[A-Za-z0-9%+/]{40,}/.test(v) || /(?<!\d)01[016789][-. )]?\d{3,4}[-. ]?\d{4}(?!\d)/.test(v));
}

const shortName = (title) => {
  const t = String(title ?? '').trim();
  const i = t.indexOf('_');
  return i > 0 && i < t.length - 1 ? t.slice(i + 1).trim() : t;
};
const ROWS = /^(numOfRows|num_of_rows|rows|perPage)$/i;

/** 카탈로그 항목 하나 → 정의. 실리지 않은 항목이면 null. */
/** 포털 문서 주소에 섞인 보이지 않는 글자(BOM, 폭 없는 공백)를 지우고 질의 문자열을 뗀다. */
export const cleanUrl = (u) => String(u ?? '').replace(/[\u200B-\u200D\uFEFF\s]/g, '').split('?')[0];

/**
 * 페이지 종류:
 *   data  — 데이터를 받은 API. 실제 응답을 싣는다.
 *   shape — 이용허락범위가 공공누리 제2~4유형. 실제로 받은 응답에서 값을 모두 지우고 구조(필드 이름·타입)만 싣는다.
 *   doc   — 데이터를 받지 못한 API. 포털 문서의 요청 방법과, 문서 예시 값으로 불렀을 때 실제로 온 응답(오류·0건)을 싣는다.
 * hideRequest: 요청 주소나 변수 값이 키처럼 보여 유출 검사에 걸리는 API. 주소·코드를 싣지 않고 부르지도 않는다.
 */
export function kindOf(e) {
  if (e.status === 'ok') return 'data';
  if (e.status === 'license') return 'shape';
  return 'doc';
}

export function autoDef(e) {
  if (e.curated || !e.op || !e.query) return null;
  const hideRequest = requestLooksLikeKey(e);
  // 주소를 싣지 않는 것은 부르지도 않으므로 문서 페이지가 된다(데이터를 받았어도).
  const kind = hideRequest ? 'doc' : kindOf(e);
  const op = e.op;
  e = { ...e, query: e.query.map(([k, v]) => [k, decodeExample(String(v))]) };
  const sent = new Map(e.query.map(([k, v]) => [k, v]));
  const docs = new Map(op.params.map((p) => [p.name, p]));
  const params = [];
  for (const [name, value] of e.query) {
    const d = docs.get(name);
    params.push({ name, required: Boolean(d?.required), ...(hideRequest ? {} : { example: String(value) }), desc: d?.desc || (name === e.formatParam ? 'json을 넣으면 JSON. 빼면 기본 형식' : name) });
  }
  for (const p of op.params) {
    if (sent.has(p.name) || /^service_?key$/i.test(p.name)) continue;
    params.push({ name: p.name, required: Boolean(p.required), desc: p.desc || p.name });
  }
  const rowsParam = e.query.find(([k]) => ROWS.test(k))?.[0] ?? null;
  const gotData = kind === 'data' || (kind === 'shape' && e.shapeOk);
  const fmt = e.format ?? (sent.has(e.formatParam) ? 'json' : 'xml');
  const samples = [];
  if (hideRequest) { /* 부르지 않는다 */ } else if (!gotData) {
    samples.push({ id: 'attempt', label: '문서 예시 값으로 부른 요청', kind: 'error', format: fmt, accept: 'any', expect: '[\\s\\S]' });
    samples.push({ id: 'bad-key', label: '틀린 키', kind: 'error', format: fmt, fakeKey: true, accept: 'not-success', expect: '[\\s\\S]' });
  } else {
  samples.push({ id: 'ok', label: `예시 요청 (${op.name})`, kind: 'success', format: e.format, accept: 'success', expect: '[\\s\\S]' });
  if (rowsParam) samples.push({ id: 'ok-single', label: '1건만 요청', kind: 'success', format: e.format, params: { [rowsParam]: '1' }, accept: 'success', optional: true, expect: '[\\s\\S]' });
  if (e.format === 'json' && e.formatParam && sent.has(e.formatParam)) {
    samples.push({ id: 'ok-xml', label: `형식 변수(${e.formatParam})를 뺀 요청`, kind: 'success', format: 'xml', params: { [e.formatParam]: null }, accept: 'success', optional: true, expect: '[\\s\\S]' });
  }
  samples.push({ id: 'bad-key', label: '틀린 키', kind: 'error', format: e.format, fakeKey: true, accept: 'not-success', expect: '[\\s\\S]' });
  }
  const context = [e.title, e.keywords, op.name, op.desc].join(' ');
  const firstTry = e.tries?.[0];
  return {
    id: String(e.portalId),
    order: 1000 + e.rank,
    auto: true,
    kind,
    hideRequest,
    // 이용 조건 때문에 값을 지우고 구조만 싣는다(src/fetch.js 의 skeleton)
    skeleton: kind === 'shape',
    reason: kind === 'doc' ? (hideRequest ? 'key-like-url' : e.status) : null,
    tries: kind === 'doc' ? (e.tries ?? []) : [],
    note: kind === 'doc' ? (e.note ?? null) : null,
    rank: e.rank,
    applyCount: e.applyCount ?? null,
    name: shortName(e.title),
    portalName: e.title,
    provider: e.provider ?? '—',
    category: String(e.classification ?? '기타').split(' - ')[0].trim() || '기타',
    summary: (op.desc ? `${op.name}: ${op.desc}` : op.name).replace(/\s+/g, ' ').slice(0, 180),
    portalUrl: `https://www.data.go.kr/data/${e.portalId}/openapi.do`,
    approval: e.approval ?? '—',
    dailyLimit: e.traffic ?? '—',
    updateCycle: e.updateCycle ?? '—',
    license: e.license,
    portalCheckedAt: e.checkedAt,
    style: 'traditional',
    watchId: e.watchId,
    mask: [...new Set([...maskFor(op.fields, context), ...(EXTRA_MASK[e.portalId] ?? []), ...(LICENSED_SHOP.test(op.url) ? SHOP_FIELDS : []), ...(/온비드/.test(e.title) ? ONBID_FIELDS : []), ...(/한국마사회/.test(e.title) ? RACING_FIELDS : [])])],
    opName: op.name,
    opsCount: e.opsCount,
    discovery: {
      date: e.checkedAt,
      // 문서의 예시 값 그대로는 안 되고 바꾼 값으로 됐는지(함정 근거)
      firstKind: firstTry?.kind ?? null, firstCode: firstTry?.code ?? null, tries: e.tries?.length ?? 0,
      freshened: e.query.some(([, v]) => /^\{(today|isodate|ym)-1\}$/.test(String(v))),
      opIndex: e.opIndex ?? 0,
      formatParamAdded: e.formatParam === '_type' && !docs.has('_type'),
    },
    request: { method: op.method === 'POST' ? 'GET' : (op.method ?? 'GET'), url: cleanUrl(op.url), keyParam: e.keyParam, params },
    samples,
    fields: op.fields.filter((f) => f.name).map((f) => ({ name: f.path, meaning: f.desc || f.name })),
    pitfalls: [],
    demo: { type: 'auto-table', sample: gotData && !hideRequest ? 'ok' : (samples[0]?.id ?? 'ok'), caption: '응답의 목록을 표로' },
  };
}

export function loadAutoDefs(catalog = loadCatalog()) {
  return catalog.map(autoDef).filter(Boolean);
}

// ---------- 받은 응답에서 함정 찾기 ----------

const typeName = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const parse = (snap) => { try { return JSON.parse(snap?.body ?? ''); } catch { return null; } };

export { listOf };

/** 목록 항목들의 필드별로 본 타입과 값 모양을 모은다. */
export function fieldStats(items) {
  const s = new Map();
  for (const it of items) {
    for (const [k, v] of Object.entries(it ?? {})) {
      const r = s.get(k) ?? { types: new Set(), numericText: 0, comma: 0, blank: 0, n: 0 };
      r.types.add(typeName(v));
      r.n++;
      if (typeof v === 'string') {
        if (/^-?\d+(\.\d+)?$/.test(v.trim()) && v.trim() !== '') r.numericText++;
        if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v.trim())) r.comma++;
        if (v !== '' && v.trim() === '') r.blank++;
      }
      s.set(k, r);
    }
  }
  return s;
}

const list = (names, max = 6) => `${names.slice(0, max).join(', ')}${names.length > max ? ` 외 ${names.length - max}개` : ''}`;
const codeOf = (json) => json?.response?.header?.resultCode ?? json?.header?.resultCode ?? json?.resultCode ?? json?.result?.resultCode ?? null;
const msgOf = (json) => json?.response?.header?.resultMsg ?? json?.header?.resultMsg ?? json?.resultMsg ?? null;

/**
 * 받은 응답(snaps: 샘플 id → 저장 응답)에서 함정을 찾는다. 각 함정은 { title, body, source: '실제 호출', evidence }.
 * 찾는 것: 정상 코드 모양, 1건일 때 객체, 숫자가 글자로 옴, 쉼표 든 숫자, 빈 칸 한 글자, 같은 필드의 타입 섞임,
 * JSON을 달라 해도 XML, 틀린 키에 HTTP 200, 콘텐츠 형식 머리말이 본문과 다름, 문서와 응답의 필드 차이,
 * 문서의 예시 값으로는 데이터가 안 옴.
 */
export function autoPitfalls(def, snaps) {
  const out = [];
  const add = (title, body, evidence) => out.push({ title, body, source: '실제 호출', evidence });
  const ok = snaps.get('ok');
  const json = parse(ok);
  const at = (snap) => (snap?.fetchedAt ? snap.fetchedAt.slice(0, 10) : '');

  if (json) {
    const code = codeOf(json);
    if (code != null && String(code) !== '00') {
      add(`정상 코드가 "00"이 아니라 "${code}"다`, `정상 응답의 resultCode가 "${code}"${msgOf(json) ? `, resultMsg가 "${msgOf(json)}"` : ''}로 왔다. 다른 API처럼 resultCode === "00"으로 성공을 판정하면 정상 응답을 실패로 처리한다.`, `"${def.samples[0].label}" 응답 (${at(ok)})`);
    }
    const items = listOf(json);
    const stats = fieldStats(items);
    const numericText = [...stats].filter(([, r]) => r.numericText > 0 && r.numericText === r.n).map(([k]) => k);
    if (numericText.length) add('숫자 값이 글자로 온다', `${list(numericText)} 값은 숫자 모양인데 JSON에서 글자("123")로 왔다. 숫자로 계산하거나 비교하려면 바꿔서 쓴다.`, `"${def.samples[0].label}" 응답 (${at(ok)})`);
    const comma = [...stats].filter(([, r]) => r.comma > 0).map(([k]) => k);
    if (comma.length) add('쉼표가 든 숫자가 온다', `${list(comma)} 값에 천 단위 쉼표가 들어 있다("1,234"). 숫자로 바로 바꾸면 실패한다. 쉼표를 지우고 바꾼다.`, `"${def.samples[0].label}" 응답 (${at(ok)})`);
    const blank = [...stats].filter(([, r]) => r.blank > 0).map(([k]) => k);
    if (blank.length) add('값이 없으면 빈 칸 한 글자(" ")로 오는 필드가 있다', `${list(blank)}에 " "(빈 칸)이 왔다. 빈 글자("")나 null로 검사하면 값이 있는 것으로 처리된다. 앞뒤 공백을 지우고 본다.`, `"${def.samples[0].label}" 응답 (${at(ok)})`);
    const mixed = [...stats].filter(([, r]) => [...r.types].filter((t) => t !== 'null').length > 1).map(([k, r]) => `${k}(${[...r.types].join('·')})`);
    if (mixed.length) add('같은 필드의 타입이 줄마다 다르다', `${list(mixed)}. 타입이 정해진 객체로 바로 읽으면 깨진다.`, `"${def.samples[0].label}" 응답 (${at(ok)})`);

    const single = parse(snaps.get('ok-single'));
    if (single) {
      const it = single?.response?.body?.items ?? single?.body?.items;
      if (it && typeof it === 'object' && !Array.isArray(it) && it.item && !Array.isArray(it.item) && typeof it.item === 'object') {
        add('1건이면 배열이 아니라 객체로 온다', '결과가 1건이면 items.item이 배열이 아니라 객체로 왔다. 여러 건일 때만 시험한 코드는 1건인 날 깨진다. 배열이 아니면 배열로 감싸서 쓴다.', `"1건만 요청" 응답 (${at(snaps.get('ok-single'))})`);
      }
    }
    // 문서와 응답의 필드 차이
    const docNames = new Set(def.fields.map((f) => String(f.name).split('.').pop()));
    const seen = new Set();
    const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { seen.add(k); walk(x); } };
    walk(json);
    const structural = new Set(['response', 'header', 'body', 'items', 'item', 'resultCode', 'resultMsg', 'numOfRows', 'pageNo', 'totalCount']);
    const itemKeys = new Set(items.flatMap((i) => Object.keys(i ?? {})));
    const missing = [...docNames].filter((n) => !seen.has(n) && !structural.has(n));
    if (docNames.size >= 3 && missing.length >= 3) add('문서에 있는 필드 일부가 응답에 없다', `포털 문서의 응답 필드 ${docNames.size}개 중 ${missing.length}개(${list(missing)})가 받은 응답에 없었다. 값이 없을 때 필드를 빼는 API이거나 문서가 오래된 것이다. 없을 수 있다고 보고 읽는다.`, `"${def.samples[0].label}" 응답 (${at(ok)})와 포털 문서`);
    const extra = [...itemKeys].filter((n) => !docNames.has(n));
    if (docNames.size >= 3 && extra.length >= 3) add('문서에 없는 필드가 응답에 온다', `받은 응답의 목록에 포털 문서에 없는 필드 ${extra.length}개(${list(extra)})가 있었다. 필드 풀이 표 아래에 따로 적었다.`, `"${def.samples[0].label}" 응답 (${at(ok)})와 포털 문서`);
  }
  if (ok && ok.body && def.samples[0].format === 'xml' && def.discovery?.formatParamAdded === false && /=json|=JSON/.test(ok.request?.url ?? '')) {
    add('JSON을 달라고 해도 XML이 온다', '형식 변수에 json을 넣어 불렀는데 XML이 왔다. JSON 파서로 바로 읽으면 깨진다.', `"${def.samples[0].label}" 응답 (${at(ok)})`);
  }
  if (ok?.contentType && json && /xml|html/i.test(ok.contentType)) {
    add('본문은 JSON인데 콘텐츠 형식 머리말은 XML·HTML이다', `Content-Type이 "${ok.contentType}"로 왔다. 머리말을 보고 파서를 고르는 라이브러리는 JSON을 XML로 읽으려 한다.`, `"${def.samples[0].label}" 응답 (${at(ok)})`);
  }
  const bad = snaps.get('bad-key');
  if (bad && bad.status >= 200 && bad.status < 300) {
    add('키가 틀려도 HTTP 200이다', `틀린 키로 불렀는데 HTTP ${bad.status}이 왔다. HTTP 상태만 보면 정상으로 보인다. 본문의 코드(키 오류는 보통 30)를 먼저 본다.`, `"틀린 키" 응답 (${at(bad)})`);
  } else if (bad && bad.status >= 400 && /OpenAPI_ServiceResponse/.test(bad.body ?? '') && json) {
    add('키가 틀리면 정상 응답과 다른 봉투가 온다', `틀린 키로 부르면 HTTP ${bad.status}에 OpenAPI_ServiceResponse.cmmMsgHeader가 온다. 정상 응답의 모양과 겹치는 필드가 없으므로 HTTP 상태를 먼저 본다.`, `"틀린 키" 응답 (${at(bad)})`);
  }
  if (/^http:\/\//.test(def.request.url) && !def.hideRequest) {
    add('https로는 부를 수 없어 키가 암호화되지 않은 채 나간다', `문서의 주소가 http이고, 같은 주소를 https로 부르면 연결되지 않았다. 공용 와이파이 같은 곳에서는 키가 노출될 수 있다. 브라우저에서 바로 부르지 말고 서버에서 부른다.`, '2026-12-27에 이 주소를 https로 불러 본 결과(연결 실패)');
  }
  const d = def.discovery;
  if (def.kind === 'data' && d && d.tries > 1 && d.firstKind && d.firstKind !== 'success') {
    const what = d.freshened ? '날짜 변수를 최근 날짜로 바꿔야' : d.opIndex > 0 ? '다른 기능으로 불러야' : '선택 변수를 빼야';
    add('포털 문서의 예시 값으로는 데이터가 오지 않았다', `문서의 예시 값 그대로 불렀을 때는 ${d.firstKind === 'empty' ? '0건' : `오류${d.firstCode ? `(코드 ${d.firstCode})` : ''}`}이 왔고, ${what} 데이터가 왔다. 이 페이지의 요청은 그렇게 바꾼 것이다.`, `${d.date}에 자동으로 ${d.tries}번 불러 본 결과`);
  }
  return out;
}

/** 필드 풀이 표의 "실제로 받아 보니" 칸: 필드 이름 → 본 타입. */
export function observedTypes(snaps) {
  const json = parse(snaps.get('ok'));
  if (!json) return null;
  const seen = new Map();
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { const s = seen.get(k) ?? new Set(); s.add(typeName(x)); seen.set(k, s); walk(x); }
  };
  walk(json);
  return seen;
}

/**
 * 응답에서 값을 모두 지우고 구조만 남긴다(이용 조건이 공공누리 제2~4유형인 API). 글자는 "…", 숫자는 0, 참·거짓은 그대로.
 * 결과 코드·메시지·건수(resultCode, resultMsg, totalCount, numOfRows, pageNo)는 남긴다. 데이터가 아니라 봉투다.
 */
const KEEP = /^(resultCode|resultMsg|totalCount|numOfRows|pageNo|currentCount|matchCount|page|perPage)$/;
export function skeleton(body) {
  const text = String(body ?? '');
  const t = text.trimStart();
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      const walk = (v, k) => (KEEP.test(k) ? v : Array.isArray(v) ? v.map((x) => walk(x, '')) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, walk(x, kk)])) : typeof v === 'string' ? (v === '' ? '' : '…') : typeof v === 'number' ? 0 : v);
      return JSON.stringify(walk(JSON.parse(t), ''), null, 2);
    } catch { return '(구조를 읽지 못해 싣지 않았다)'; }
  }
  if (t.startsWith('<')) return text.replace(/<([A-Za-z_][\w.:-]*)([^>]*)>([^<]+)<\/\1>/g, (m, tag, attr, v) => (KEEP.test(tag) || !v.trim() ? m : `<${tag}${attr}>…</${tag}>`));
  return '(구조를 읽지 못해 싣지 않았다)';
}

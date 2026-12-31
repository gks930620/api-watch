// 포털 명세(src/auto/portal.js 가 뽑은 것)로 요청을 만들어 보고, 돌아온 응답을 판정한다.
// 네트워크는 callImpl 로 받는다(테스트에서 가짜를 넣는다). 키는 어디에도 남기지 않는다.
import { expandTokens } from '../defs.js';

/** JSON 을 달라는 변수로 쓰이는 이름들. 명세에 있으면 그 이름에 json 을 넣는다. */
const FORMAT_PARAMS = ['_type', 'type', 'dataType', 'resultType', 'returnType', 'format', 'response_type', 'respType', 'rtnType', 'dataFormat'];
const KEY_PARAM = /^service_?key$/i;
const PLACEHOLDER = /인증키|URL\s*Encode|발급|serviceKey|서비스\s*키|^-$|^\s*$/i;

const pad = (n) => String(n).padStart(2, '0');
function kst(now) {
  const k = new Date(now + 9 * 3600 * 1000);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate() };
}

/** 문서 예시 값이 퍼센트 인코딩된 채(%EC%84%9C...) 적혀 있으면 푼다. 보낼 때 한 번 인코딩된다. */
export function decodeExample(v) {
  if (!/^(%[0-9A-Fa-f]{2}|[A-Za-z0-9._~-])+$/.test(v) || !/%[89A-Fa-f][0-9A-Fa-f]/.test(v)) return v;
  try { return decodeURIComponent(v); } catch { return v; }
}

/** 예시 값이 날짜 꼴이면 "최근 날짜" 표시({today-1}, {isodate-1}, {ym-1})로 바꾼다. 아니면 null. 표시는 부를 때 그날 날짜로 바뀐다. */
export function freshenToken(value) {
  const v = String(value ?? '');
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])[0-5]\d$/.test(v)) return '{today-1}0000';
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])$/.test(v)) return '{today-1}00';
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(v)) return '{today-1}';
  if (/^(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) return '{isodate-1}';
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])$/.test(v)) return '{ym-1}';
  return null;
}

/** 예시 값이 오래된 날짜이면 최근 날짜로 바꾼 값(같은 모양). 아니면 null. */
export function freshenDate(value, now = Date.now()) {
  const v = String(value ?? '');
  const t = kst(now);
  const yd = new Date(Date.UTC(t.y, t.m - 1, t.d - 1));
  const lm = new Date(Date.UTC(t.y, t.m - 2, 1));
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(v)) return `${yd.getUTCFullYear()}${pad(yd.getUTCMonth() + 1)}${pad(yd.getUTCDate())}`;
  if (/^(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) return `${yd.getUTCFullYear()}-${pad(yd.getUTCMonth() + 1)}-${pad(yd.getUTCDate())}`;
  if (/^(19|20)\d{2}(0[1-9]|1[0-2])$/.test(v)) return `${lm.getUTCFullYear()}${pad(lm.getUTCMonth() + 1)}`;
  return null;
}

/**
 * 기능 하나로 보낼 요청 꼴을 만든다. 키 자리는 keyParam 으로 따로 둔다.
 * mode: 'json' | 'xml' (json 이면 형식 변수에 json 을 넣고, xml 이면 형식 변수를 뺀다)
 * fresh: 참이면 오래된 날짜 예시를 최근 날짜로 바꾼다.
 * 돌려줌: { url, keyParam, params: [[이름, 값]], formatParam }
 */
const START = /(bgn|begin|start|strt|from|frst|sdate|stdt|_st$|^st[A-Z_]|fr$)/i;
const ENDP = /(end|_ed$|^ed[A-Z_]|to$|edate|lst)/i;
/** 날짜 꼴 예시 값을 "최근 n일" 표시로 바꾼다. 꼴(8·10·12자리, YYYY-MM-DD)은 그대로 둔다. */
function rangeToken(value, isEnd, days = 7) {
  const v = String(value ?? '');
  const off = isEnd ? '' : `-${days}`;
  if (/^(19|20)\d{6}([01]\d|2[0-3])[0-5]\d$/.test(v)) return `{today${off}}${isEnd ? '2359' : '0000'}`;
  if (/^(19|20)\d{6}([01]\d|2[0-3])$/.test(v)) return `{today${off}}${isEnd ? '23' : '00'}`;
  if (/^(19|20)\d{6}$/.test(v)) return `{today${off}}`;
  if (/^(19|20)\d{2}-\d{2}-\d{2}$/.test(v)) return `{isodate${off}}`;
  return null;
}

export function requestOf(op, { mode = 'json', fresh = false, now = Date.now(), rows = 3, requiredOnly = false, url = null, window = false } = {}) {
  const keyParam = op.params.find((p) => KEY_PARAM.test(p.name))?.name ?? 'serviceKey';
  const params = [];
  let formatParam = null;
  for (const p of op.params) {
    if (KEY_PARAM.test(p.name) || p.in === 'header' || p.in === 'body' || p.in === 'path') continue;
    let v = decodeExample(p.example == null ? '' : String(p.example).trim());
    if (FORMAT_PARAMS.some((f) => f.toLowerCase() === p.name.toLowerCase())) {
      formatParam = p.name;
      if (mode === 'xml') continue;
      v = /^[A-Z]+$/.test(v) ? 'JSON' : 'json';
      params.push([p.name, v]);
      continue;
    }
    if (/^numOfRows$|^num_of_rows$|^rows$|^perPage$/i.test(p.name)) v = String(rows);
    if (/^pageNo$|^page_no$|^page$/i.test(p.name) && !v) v = '1';
    if (PLACEHOLDER.test(v)) { if (!p.required) continue; v = ''; }
    if (fresh) v = freshenToken(v) ?? v;
    // window: 시작·끝 짝이 있는 날짜 변수를 "최근 7일"로(기간이 너무 길거나 오래되면 07·08 오류나 0건이 오는 API)
    if (window) v = (START.test(p.name) ? rangeToken(v, false) : ENDP.test(p.name) ? rangeToken(v, true) : null) ?? (freshenToken(v) ?? v);
    if (requiredOnly && !p.required && !/^pageNo$|^numOfRows$/i.test(p.name)) continue;
    if (!v && !p.required) continue;
    params.push([p.name, v]);
  }
  if (mode === 'json' && !formatParam) params.push(['_type', 'json']);
  return { url: String(url ?? op.url).replace(/[\u200B-\u200D\uFEFF\s]/g, ''), keyParam, params, formatParam: formatParam ?? (mode === 'json' ? '_type' : null) };
}

/** 데이터가 아니라 봉투인 이름: 결과 코드·메시지·쪽 정보·요청을 되돌려 준 것 */
const ENVELOPE = /^(header|head|msgHeader|cmmMsgHeader|comMsgHeader|resHeader|dsSch)$/i;
const NOT_DATA = /code$|codeCd$|headerCd|msg|message|error|request|response|success|count|cnt$|^page|page$|numOfRows|perPage|dataType|^type$|^size$|^totPage/i;
/**
 * 데이터가 들어 있는지. 칸이 둘 이상인 객체의 목록이 있거나(전체 건수와 상관없이),
 * 목록이 없어도 봉투가 아닌 값이 하나라도 있으면(건수 하나만 주는 통계, 파일 주소 등) 데이터로 본다. 빈 목록([])은 데이터가 아니다.
 */
export function hasData(text, format, totalCount = NaN) {
  if (format === 'json') {
    let json;
    try { json = JSON.parse(text); } catch { return /"(?:item|items|data|row|list|itemList)"\s*:\s*(?:\[\s*)?\{/.test(text); }
    let list = false;
    let leaf = false;
    const walk = (v, key) => {
      if (ENVELOPE.test(key)) return;
      if (Array.isArray(v)) {
        if (v.some((x) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length > 0 && !Object.keys(x).every((k) => ENVELOPE.test(k) || /^(body|RESULT)$/.test(k)))) {
          if (v.some((x) => Object.keys(x ?? {}).some((k) => !ENVELOPE.test(k) && !(Array.isArray(x[k]) && x[k].length === 0)))) list = true;
        }
        v.forEach((x) => walk(x, key));
      } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
      else if (v !== null && String(v).trim() !== '' && !NOT_DATA.test(key)) leaf = true;
    };
    walk(json, '');
    return list || (leaf && totalCount !== 0);
  }
  if (format !== 'xml') return false;
  if (/<(?:item|itemList|row|list)>\s*<|<(?:item|itemList|row|list)>[^<\s]/i.test(text)) return true;
  if (totalCount === 0) return false;
  const inner = text.replace(/<(header|head|msgHeader|cmmMsgHeader|comMsgHeader)>[\s\S]*?<\/\1>/gi, '');
  return [...inner.matchAll(/<([A-Za-z_][\w.-]*)>(?:<!\[CDATA\[)?([^<\]]*)/g)].some((m) => m[2].trim() !== '' && !NOT_DATA.test(m[1]));
}

/** 응답 본문을 판정한다. */
export function classify(status, contentType, body) {
  const text = String(body ?? '');
  const t = text.trimStart();
  const format = t.startsWith('{') || t.startsWith('[') ? 'json' : t.startsWith('<') ? (/^<!doctype html|^<html/i.test(t) ? 'html' : 'xml') : 'text';
  const pick = (re) => re.exec(text)?.[1]?.trim();
  const code = pick(/"resultCode"\s*:\s*"?([^",}]+)"?/) ?? pick(/<resultCode>([^<]*)</) ?? pick(/<headerCd>([^<]*)</) ?? pick(/"headerCd"\s*:\s*"?([^",}]+)"?/) ?? pick(/"(?:returnReasonCode|RESULT_CODE|code)"\s*:\s*"?([^",}]+)"?/) ?? pick(/<returnReasonCode>([^<]*)</);
  const msg = pick(/"resultMsg"\s*:\s*"([^"]*)"/) ?? pick(/<resultMsg>([^<]*)</) ?? pick(/<headerMsg>([^<]*)</) ?? pick(/"(?:errMsg|returnAuthMsg|msg|message)"\s*:\s*"([^"]*)"/) ?? pick(/<(?:errMsg|returnAuthMsg)>([^<]*)</);
  const keyError = /SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_KEY_IS_NULL|SERVICE_ACCESS_DENIED|등록되지 않은 (?:서비스)?키|등록되지 않은 인증키|인증키가 유효하지/i.test(text);
  const totalCount = Number(pick(/"totalCount"\s*:\s*"?(\d+)/) ?? pick(/<totalCount>(\d+)</) ?? NaN);
  const hasItems = hasData(text, format, totalCount);
  // 정상 코드는 기관마다 다르다: 00, 000, 0, OK, INFO-000, 그리고 K0·C00 처럼 앞에 글자가 붙은 것(메시지가 NORMAL 인 것만)
  const okCode = code == null || (code === '200' && status < 300) || /^0+$|^OK$|^INFO-0+$|^NORMAL/i.test(code) || (/^[A-Z]0+$/.test(code) && /NORMAL|정상|성공|success/i.test(msg ?? ''));
  let kind;
  if (format === 'html' || format === 'text') kind = 'bad-format';
  else if (keyError) kind = 'key';
  else if (status >= 400) kind = 'http';
  else if (!okCode) kind = 'error';
  else if (hasItems) kind = 'success';
  else kind = 'empty';
  return { kind, format, code: code ?? null, msg: msg ?? null, totalCount: Number.isNaN(totalCount) ? null : totalCount, status, contentType: contentType ?? null };
}

/** [[이름, 값]] → 질의 문자열. 키는 encodedKey 로 맨 앞에 붙인다. 날짜 표시({today-1} 등)는 now 기준으로 바꾼다. */
export function queryOf(req, encodedKey, now = Date.now()) {
  const parts = [`${req.keyParam}=${encodedKey}`];
  for (const [k, v] of req.params) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(expandTokens(String(v), new Date(now)))}`);
  return `${req.url}?${parts.join('&')}`;
}

/**
 * 기능 하나로 시도할 요청들. 예시 값 그대로 → 최근 날짜 → 필수 변수만 → 필수 변수만 + 최근 날짜 → (있으면) 다른 주소 꼴.
 * 같은 요청은 한 번만 넣는다.
 */
export function candidateRequests(op, { now = Date.now(), pool = null } = {}) {
  const list = [
    requestOf(op, { now }),
    requestOf(op, { now, fresh: true }),
    requestOf(op, { now, requiredOnly: true }),
    requestOf(op, { now, requiredOnly: true, fresh: true }),
    requestOf(op, { now, window: true }),
    requestOf(op, { now, window: true, requiredOnly: true }),
    // JSON 형식 변수를 넣으면 오류가 나는 API가 있다. 기본 형식(보통 XML)으로도 불러 본다.
    requestOf(op, { now, mode: 'xml' }),
  ];
  // 필수 변수의 예시 값이 문서에 없으면, 다른 API·기능의 실제 응답에 나온 같은 이름의 값을 넣어 본다(예: 노선 목록의 busRouteId).
  if (pool) {
    const filled = { ...op, params: op.params.map((p) => (p.required && (p.example == null || String(p.example).trim() === '' || PLACEHOLDER.test(String(p.example))) && !/^service_?key$/i.test(p.name) && pool.get(p.name.toLowerCase()) ? { ...p, example: pool.get(p.name.toLowerCase()) } : p)) };
    if (filled.params.some((p, i) => p !== op.params[i])) {
      list.push(requestOf(filled, { now }), requestOf(filled, { now, mode: 'xml' }), requestOf(filled, { now, window: true }));
    }
  }
  for (const u of [...(op.altUrls ?? []), op.altUrl].filter((x) => x && x !== op.url)) list.push(requestOf(op, { now, url: u }));
  const seen = new Set();
  return list.filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * 실제 응답들에서 "필드 이름 → 값" 하나씩을 모은다(소문자 이름). 문서에 예시 값이 없는 필수 변수를 채울 때 쓴다.
 * 너무 긴 값(80자 넘음), 빈 값은 넣지 않는다. 먼저 본 값을 쓴다.
 */
export function valuePool(bodies) {
  const pool = new Map();
  const put = (k, v) => {
    const s = String(v ?? '').trim();
    if (!k || !s || s.length > 80 || s === '(가림)' || s === '…' || pool.has(k.toLowerCase())) return;
    pool.set(k.toLowerCase(), s);
  };
  for (const body of bodies) {
    const text = String(body ?? '');
    for (const m of text.matchAll(/"([A-Za-z_][\w]*)"\s*:\s*"?([^",{}\[\]]*)"?\s*[,}]/g)) put(m[1], m[2]);
    for (const m of text.matchAll(/<([A-Za-z_][\w]*)>([^<]+)<\/\1>/g)) put(m[1], m[2]);
  }
  return pool;
}

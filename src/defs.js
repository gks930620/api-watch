// apis/*.json 정의를 읽고 검사한다. 요청 주소를 만드는 규칙도 여기 있다.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const APIS_DIR = join(ROOT, 'apis');
export const DATA_DIR = join(ROOT, 'data');
export const SITE_DIR = join(ROOT, 'site');

export const SAMPLE_KINDS = ['success', 'empty', 'error'];
export const STYLES = ['traditional', 'odcloud'];
export const DEMO_TYPES = ['holiday-calendar', 'forecast-table', 'pet-cards', 'business-status', 'auction-table', 'trade-table', 'auto-table'];
export const PITFALL_SOURCES = ['실제 호출', '문서'];

export function loadDefs(dir = APIS_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}

/** 정의 하나를 검사해 문제 목록을 돌려준다. 비어 있으면 통과. */
export function validateDef(def) {
  const e = [];
  const need = (cond, msg) => { if (!cond) e.push(`${def?.id ?? '(id 없음)'}: ${msg}`); };
  const str = (v) => typeof v === 'string' && v.trim() !== '';

  need(str(def.id) && /^[a-z0-9-]+$/.test(def.id), 'id는 영문 소문자·숫자·하이픈');
  for (const k of ['name', 'portalName', 'provider', 'category', 'summary', 'approval', 'dailyLimit', 'updateCycle', 'license']) {
    need(str(def[k]), `${k}가 비어 있음`);
  }
  need(/^https:\/\/www\.data\.go\.kr\/data\/\d+\/openapi\.do$/.test(def.portalUrl ?? ''), 'portalUrl은 포털 상세 주소');
  need(STYLES.includes(def.style), `style은 ${STYLES.join(' | ')}`);
  need(/^\d{4}-\d{2}-\d{2}$/.test(def.portalCheckedAt ?? ''), 'portalCheckedAt은 포털 상세 페이지를 읽은 날짜 (YYYY-MM-DD)');

  const r = def.request ?? {};
  need(['GET', 'POST'].includes(r.method), 'request.method는 GET 또는 POST');
  // 자동 페이지는 기관 서버의 http 주소(포트 포함)도 있다. 손으로 정리한 것은 https 만.
  need((def.auto ? /^https?:\/\/[a-z0-9.-]+(:\d+)?\/[^?#\s]+$/i : /^https:\/\/[a-z0-9.-]+\/[^?#\s]+$/i).test(r.url ?? ''), 'request.url은 질의 문자열 없는 https 주소');
  need(str(r.keyParam), 'request.keyParam이 비어 있음');
  need(Array.isArray(r.params) && r.params.length > 0, 'request.params가 비어 있음');
  const names = new Set();
  for (const p of r.params ?? []) {
    need(str(p.name), '변수 이름이 비어 있음');
    need(!names.has(p.name), `변수 ${p.name} 중복`);
    names.add(p.name);
    need(typeof p.required === 'boolean', `변수 ${p.name}: required는 true/false`);
    need(str(p.desc), `변수 ${p.name}: desc가 비어 있음`);
    need(p.example === undefined || typeof p.example === 'string', `변수 ${p.name}: example은 문자열`);
    need(p.name !== r.keyParam, `키 변수(${r.keyParam})는 params에 넣지 않는다. 키 자리는 항상 ***`);
    need(!/[A-Za-z0-9%+/]{40,}/.test(p.example ?? ''), `변수 ${p.name}: example에 키처럼 보이는 긴 값`);
  }
  if (r.method === 'POST') need(str(r.bodyTemplate), 'POST는 request.bodyTemplate 필요');

  // 자동 페이지 중 주소를 싣지 않는 것(hideRequest)은 부르지 않으므로 샘플이 없다.
  need(Array.isArray(def.samples) && (def.samples.length > 0 || def.hideRequest), 'samples가 비어 있음');
  const ids = new Set();
  for (const s of def.samples ?? []) {
    need(str(s.id) && /^[a-z0-9-]+$/.test(s.id), `샘플 id 형식: ${s.id}`);
    need(!ids.has(s.id), `샘플 ${s.id} 중복`);
    ids.add(s.id);
    need(str(s.label), `샘플 ${s.id}: label이 비어 있음`);
    need(SAMPLE_KINDS.includes(s.kind), `샘플 ${s.id}: kind는 ${SAMPLE_KINDS.join(' | ')}`);
    need(['json', 'xml'].includes(s.format), `샘플 ${s.id}: format은 json | xml`);
    need(str(s.expect), `샘플 ${s.id}: expect(받은 본문이 맞는지 보는 정규식)가 비어 있음`);
    try { new RegExp(s.expect); } catch { need(false, `샘플 ${s.id}: expect가 정규식이 아님`); }
    need(s.urlSuffix === undefined || /^[A-Za-z0-9_-]+$/.test(s.urlSuffix), `샘플 ${s.id}: urlSuffix는 영문·숫자만 (주소 끝에 붙여 없는 주소를 만든다)`);
    for (const k of Object.keys(s.params ?? {})) {
      need(names.has(k), `샘플 ${s.id}: 정의에 없는 변수 ${k}`);
    }
  }
  // 자동 페이지는 JSON 을 주지 않는 API(XML만)도 있다. 성공 샘플이 하나는 있으면 된다.
  if (def.auto) need(def.kind !== 'data' || (def.samples ?? []).some((s) => s.kind === 'success'), '성공 샘플이 하나는 있어야 함');
  else {
    need((def.samples ?? []).some((s) => s.kind === 'success' && s.format === 'json'), 'JSON 성공 샘플이 하나는 있어야 함');
    // jsonOnly: 형식 변수를 넣어도 JSON만 주는 API
    need(def.jsonOnly || (def.samples ?? []).some((s) => s.kind === 'success' && s.format === 'xml'), 'XML 성공 샘플이 하나는 있어야 함');
  }
  need(def.hideRequest || (def.samples ?? []).some((s) => s.kind === 'error'), '실패 샘플이 하나는 있어야 함');

  need(Array.isArray(def.fields) && (def.auto || def.fields.length > 0), 'fields가 비어 있음');
  for (const f of def.fields ?? []) need(str(f.name) && str(f.meaning), `필드 풀이 누락: ${f.name}`);

  // 자동 페이지(def.auto)는 함정을 만들 때 받은 응답에서 찾는다(src/auto/defs.js 의 autoPitfalls). 정의에는 비어 있을 수 있다.
  need(Array.isArray(def.pitfalls) && (def.auto || def.pitfalls.length > 0), 'pitfalls가 비어 있음');
  for (const p of def.pitfalls ?? []) {
    need(str(p.title) && str(p.body), '함정 제목·내용 누락');
    need(PITFALL_SOURCES.includes(p.source), `함정 "${p.title}": source는 ${PITFALL_SOURCES.join(' | ')}`);
    need(str(p.evidence), `함정 "${p.title}": evidence(어디서 봤는지)가 비어 있음`);
  }

  need(def.demo && DEMO_TYPES.includes(def.demo.type), `demo.type은 ${DEMO_TYPES.join(' | ')}`);
  need(def.demo && (ids.has(def.demo.sample) || def.hideRequest), 'demo.sample은 samples의 id');
  for (const m of def.mask ?? []) need(str(m) && /^[A-Za-z_][\w.-]*(:[1-9]\d*)?$/.test(m), 'mask는 필드 이름 목록(앞 낱말만 남길 때는 "이름:N")');
  return e;
}

const pad = (n) => String(n).padStart(2, '0');

/** 한국 시간 기준 날짜 조각. now는 테스트에서 고정한다. */
export function kstParts(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate(), hh: k.getUTCHours(), mm: k.getUTCMinutes() };
}

export function kstStamp(now = new Date()) {
  const p = kstParts(now);
  return `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.hh)}:${pad(p.mm)} KST`;
}

/** 기상청 중기예보의 가장 최근 발표 시각(06시, 18시. 나온 뒤 1시간 여유). YYYYMMDDHHmm */
function midForecast(now) {
  const p = kstParts(new Date(now.getTime() - 3600 * 1000));
  const d = p.hh >= 18 || p.hh >= 6 ? p : kstParts(new Date(now.getTime() - 25 * 3600 * 1000));
  return `${d.y}${pad(d.m)}${pad(d.d)}${p.hh >= 6 && p.hh < 18 ? '0600' : '1800'}`;
}

/** {midfcst}(중기예보 최근 발표 시각), {dotdate-60}(YYYY.MM.DD), {today}, {today-1}, {today+14}, {year}, {month}, {ym}, {ym-1}(지난달 YYYYMM), {isodate-1}(YYYY-MM-DD) 을 한국 날짜로 바꾼다. */
export function expandTokens(value, now = new Date()) {
  if (typeof value !== 'string') return value;
  return value.replace(/\{(today|isodate|dotdate|year|month|ym|midfcst)([+-]\d+)?\}/g, (_, name, off) => {
    if (name === 'midfcst') return midForecast(now);
    const p = kstParts(now);
    const n = Number(off ?? 0);
    if (name === 'year') return String(p.y + n);
    if (name === 'month' || name === 'ym') {
      // 달을 넘기면 해도 같이 넘어간다 (1월의 {ym-1} 은 지난해 12월)
      const m = new Date(Date.UTC(p.y, p.m - 1 + n, 1));
      return name === 'ym' ? `${m.getUTCFullYear()}${pad(m.getUTCMonth() + 1)}` : pad(m.getUTCMonth() + 1);
    }
    const d = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
    const sep = name === 'isodate' ? '-' : name === 'dotdate' ? '.' : '';
    return `${d.getUTCFullYear()}${sep}${pad(d.getUTCMonth() + 1)}${sep}${pad(d.getUTCDate())}`;
  });
}

/**
 * 샘플 하나의 요청을 만든다. 값이 null인 변수는 뺀다(필수 변수를 일부러 빼는 실패 샘플용).
 * key가 없으면 키 자리는 *** 로 둔다(화면용). 돌려주는 maskedUrl은 항상 ***.
 */
export function buildRequest(def, sample = {}, { key = null, now = new Date() } = {}) {
  // urlSuffix: 주소 끝에 글자를 붙여 "없는 서비스" 응답을 받는 실패 샘플용
  const r = sample.urlSuffix ? { ...def.request, url: def.request.url + sample.urlSuffix } : def.request;
  const values = {};
  for (const p of r.params) {
    let v = p.example;
    if (sample.params && Object.hasOwn(sample.params, p.name)) v = sample.params[p.name];
    if (v === null || v === undefined) continue;
    values[p.name] = expandTokens(String(v), now);
  }
  const query = r.params.filter((p) => (p.in ?? 'query') === 'query' && values[p.name] !== undefined)
    .map((p) => `${encodeURIComponent(p.name)}=${encodeURIComponent(values[p.name])}`);
  if (sample.noKey) {
    // 키를 아예 안 보내는 실패 샘플
    const bare = `${r.url}${query.length ? `?${query.join('&')}` : ''}`;
    const b = r.method === 'POST' ? (sample.body ?? r.bodyTemplate.replace(/\{\{(\w+)\}\}/g, (_, n) => values[n] ?? '')) : null;
    return { method: r.method, url: bare, maskedUrl: bare, body: b, values };
  }
  const tail = query.length ? `&${query.join('&')}` : '';
  const maskedUrl = `${r.url}?${r.keyParam}=***${tail}`;
  // Encoding 키(% 포함)는 그대로, Decoding 키는 한 번 인코딩해 보낸다.
  const sendKey = key == null ? '***' : (/%[0-9A-Fa-f]{2}/.test(key) ? key : encodeURIComponent(key));
  const url = `${r.url}?${r.keyParam}=${sendKey}${tail}`;
  let body = null;
  if (r.method === 'POST') {
    body = sample.body ?? r.bodyTemplate.replace(/\{\{(\w+)\}\}/g, (_, n) => values[n] ?? '');
  }
  return { method: r.method, url, maskedUrl, body, values };
}

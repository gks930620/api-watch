// 자동 페이지의 목록(auto/catalog.json)을 만든다. 감시 등록부(watch/apis.json)의 공공데이터포털 항목(활용 순위 500위까지)마다
//   1) 포털 상세 페이지에서 기본 정보와 명세를 읽고(src/auto/portal.js)
//   2) 이용허락범위가 "제한 없음" 또는 공공누리 제1유형인지 보고
//   3) 키로 몇 번 불러 데이터가 오는 요청을 찾는다(src/auto/discover.js).
// 찾은 요청(기능, 변수 값)을 적어 두면, 응답 받기(src/fetch.js)가 그 요청으로 샘플을 받고 사이트에 페이지가 생긴다.
// 못 찾은 것은 이유를 적어 두고, 목록 페이지에 그대로 보여 준다.
//
// 쓰는 법: DATA_GO_KR_KEY=... node src/auto/catalog.js [--only 15126474,15001698] [--retry] [--refresh-pages]
//   --retry          지난번에 못 실은 것만 다시 불러 본다(실린 것은 그대로 둔다)
//   --refresh-pages  받아 둔 포털 페이지(.cache/portal/)를 다시 받는다
// 원본 호출: API 하나에 최대 12번. 키 값은 어디에도 남기지 않는다.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadDefs } from '../defs.js';
import { scrubKey } from '../scrub.js';
import { specOf, licenseAllowed, legacyOptions, operationsOf } from './portal.js';
import { candidateRequests, classify, queryOf, requestOf, valuePool } from './discover.js';
import { findLeaks } from '../watch/redact.js';
import { readText } from '../decode.js';
const urlLooksLikeKey = (url) => findLeaks(String(url ?? '')).length > 0;

export const CATALOG_FILE = join(ROOT, 'auto', 'catalog.json');
const CACHE_DIR = join(ROOT, '.cache', 'portal');
/** 한 응답이 이보다 크면 싣지 않는다(페이지가 너무 무거워진다). */
export const MAX_BODY = 150_000;
const MAX_TRIES = 20;

/** 사람이 맞춘 요청 값(auto/tuned.json). 포털 번호 → { opIndex, query(덮어쓸 값, null 이면 뺌), only(참이면 이것만 보냄) } 또는 { note(못 받는 까닭) } */
export function loadTuned(file = join(ROOT, 'auto', 'tuned.json')) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

/** 맞춘 값으로 만든 요청. 없으면 null. */
export function tunedRequest(op, tuned) {
  if (!op || !tuned?.query) return null;
  const base = requestOf(op);
  const kept = tuned.only ? [] : base.params.filter(([k]) => !(k in tuned.query));
  const params = [...kept, ...Object.entries(tuned.query).filter(([, v]) => v !== null)];
  const names = new Set(params.map(([k]) => k));
  return { ...base, params, formatParam: names.has(base.formatParam) ? base.formatParam : null };
}

export const REASONS = {
  license: '이용허락범위가 공공누리 제2~4유형(상업적 이용 금지 또는 변경 금지)이라 싣지 않는다',
  'no-spec': '포털 상세 페이지에서 요청 주소와 변수를 읽지 못했다',
  odcloud: 'odcloud형(api.odcloud.kr) 문서라 아직 자동으로 읽지 못한다',
  key: '이 키로는 "등록되지 않은 키"(코드 30)가 온다. 활용신청 승인이나 키 반영을 기다리는 중일 수 있다',
  denied: '"서비스 접근 거부"(코드 20·21·98 등)가 온다',
  service: '포털 문서에 적힌 주소로 부르면 "없는 서비스"(코드 12)가 온다. 문서의 주소가 바뀐 것으로 보인다',
  backend: '원본 서버 오류(코드 04·05·99, HTTP 5xx)이거나 응답이 없다',
  params: '문서의 예시 값과 최근 날짜로 불러 봤지만 데이터가 오지 않았다(0건이거나 변수 오류). 변수 값을 직접 맞춰야 한다',
  format: 'JSON·XML이 아닌 응답(HTML 등)이 온다',
  'too-big': `응답이 너무 크다(${MAX_BODY.toLocaleString('ko-KR')}자 넘음)`,
  'no-key': '키 없이 만들어 아직 불러 보지 않았다',
  'key-like-url': '요청 주소나 변수 값(암호화된 기관 번호, 품목번호 등)이 키나 휴대전화 번호처럼 보여 이 사이트의 검사에 걸린다. 검사를 느슨하게 하지 않으려고 주소·값을 싣지 않았다',
  'fetch-failed': '찾아 둔 요청으로 다시 불렀을 때 데이터가 오지 않았다. 다음 수집에서 다시 해 본다',
};

/** 시도 결과들로 못 실은 이유를 정한다. 가장 "그럴듯한" 것을 고른다. */
export function reasonOf(tries) {
  const kinds = tries.map((t) => t.kind);
  const codes = tries.map((t) => String(t.code ?? ''));
  if (kinds.includes('too-big')) return 'too-big';
  if (kinds.includes('key') || codes.includes('30')) return 'key';
  if (codes.some((c) => /^(20|21|22|98)$/.test(c))) return 'denied';
  if (kinds.some((k) => k === 'empty') || codes.some((c) => /^(03|10|11|07|08|50|INFO-03|INFO-200)$/.test(c))) return 'params';
  if (codes.length && codes.every((c) => c === '12')) return 'service';
  if (kinds.includes('bad-format') && !kinds.some((k) => ['error', 'empty'].includes(k))) return 'format';
  if (codes.includes('12') && !kinds.some((k) => ['error', 'empty'].includes(k))) return 'service';
  return 'backend';
}

async function portalPage(portalId, refresh) {
  const file = join(CACHE_DIR, `${portalId}.html`);
  if (!refresh && existsSync(file)) return readFileSync(file, 'utf8');
  const r = await fetch(`https://www.data.go.kr/data/${portalId}/openapi.do`, { headers: { 'user-agent': 'Mozilla/5.0 (public-api-gallery)' }, signal: AbortSignal.timeout(30000) });
  const t = await r.text();
  if (r.status !== 200 || t.length < 20000) throw new Error(`포털 페이지를 받지 못함 (HTTP ${r.status})`);
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(file, t);
  return t;
}

/**
 * 예전 방식 페이지의 나머지 기능 상세(첫 기능은 페이지 안에 있다)를 포털에서 받는다. 6개까지, 받아 둔 것은 다시 받지 않는다.
 * 페이지의 "조회하기" 단추가 하는 것과 같은 요청(POST /tcs/dss/selectApiDetailFunction.do)이다.
 */
export async function legacyFragments(portalId, html, refresh = false) {
  const { options, detailPk, publicDataPk } = legacyOptions(html);
  const out = new Map();
  if (!detailPk || options.length < 2) return out;
  for (const o of options.slice(1, 6)) {
    const file = join(CACHE_DIR, `${portalId}-op-${o.seq}.html`);
    if (!refresh && existsSync(file)) { out.set(o.seq, readFileSync(file, 'utf8')); continue; }
    try {
      const r = await fetch('https://www.data.go.kr/tcs/dss/selectApiDetailFunction.do', {
        method: 'POST', headers: { 'user-agent': 'Mozilla/5.0 (public-api-gallery)', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ oprtinSeqNo: o.seq, publicDataDetailPk: detailPk, publicDataPk: publicDataPk ?? String(portalId) }).toString(),
        signal: AbortSignal.timeout(30000),
      });
      const text = await r.text();
      if (r.status === 200 && /요청변수|서비스 URL|요청주소/.test(text)) { mkdirSync(CACHE_DIR, { recursive: true }); writeFileSync(file, text); out.set(o.seq, text); }
    } catch { /* 못 받은 기능은 건너뛴다 */ }
    await new Promise((x) => setTimeout(x, 200));
  }
  return out;
}

/** odcloud형(api.odcloud.kr) 페이지의 명세: 페이지의 swaggerUrl(infuser.odcloud.kr)이 가리키는 Swagger 2.0 JSON. */
export async function odcloudSwagger(portalId, html, refresh = false) {
  const url = /swaggerUrl\s*=\s*'(https:\/\/infuser\.odcloud\.kr\/[^']+)'/.exec(html)?.[1];
  if (!url) return null;
  const file = join(CACHE_DIR, `${portalId}-odcloud.json`);
  try {
    if (!refresh && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (public-api-gallery)' }, signal: AbortSignal.timeout(30000) });
    const text = await r.text();
    const json = JSON.parse(text);
    mkdirSync(CACHE_DIR, { recursive: true });
    writeFileSync(file, text);
    return json;
  } catch { return null; }
}

/** 기능 하나의 문서 정보를 카탈로그에 남길 모양으로 줄인다. */
function slimOp(op) {
  return {
    name: op.name, desc: op.desc, method: op.method ?? 'GET', url: op.url,
    params: op.params.map((p) => ({ name: p.name, desc: p.desc, required: p.required, example: p.example == null ? null : String(p.example), type: p.type ?? null })),
    fields: op.fields.map((f) => ({ path: f.path, name: f.name, desc: f.desc })),
  };
}

/**
 * API 하나를 불러 보고 카탈로그 항목을 만든다.
 * call(req) → { kind, code, status, format, body } (키를 넣고 부르는 일은 바깥에서 한다)
 */
export async function discoverOne({ entry, rank, html, fragments = new Map(), odcloud = null, curated, call, now = Date.now(), pause = 150, pool = null, tuned = null }) {
  const spec = specOf(html, fragments);
  const { meta } = spec;
  let { source, ops } = spec;
  if (!ops.length && odcloud) {
    // odcloud형: GET 기능만(POST 는 본문 모양을 문서에서 알 수 없다)
    ops = operationsOf(odcloud).filter((o) => o.method === 'GET');
    source = 'odcloud';
  }
  const base = {
    rank, portalId: entry.portalId, watchId: entry.id, curated: curated ?? null,
    title: meta.title || entry.name, provider: meta.provider ?? entry.provider ?? null, classification: meta.classification,
    keywords: meta.keywords, applyCount: meta.applyCount, license: meta.license, approval: meta.approval, traffic: meta.traffic,
    updateCycle: meta.updateCycle, modifiedAt: meta.modifiedAt, dataFormat: meta.dataFormat, source, opsCount: ops.length,
    checkedAt: new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10), // 한국 날짜
    ...(tuned?.note ? { note: tuned.note } : {}),
  };
  // 이용 조건(제2~4유형)인 것도 불러 본다. 응답의 값은 싣지 않고 구조(필드 이름·타입)만 싣는다(src/fetch.js 의 skeleton).
  const licensed = licenseAllowed(meta.license);
  if (!ops.length) return { ...base, status: licensed ? (/infuser\.odcloud\.kr/.test(html) ? 'odcloud' : 'no-spec') : 'license' };
  // 못 실은 것도 페이지(문서 + 실제로 온 실패 응답)를 만들 수 있게, 문서 예시 값으로 만든 첫 요청을 남긴다.
  const first = candidateRequests(ops[0], { now })[0];
  const fallback = { opIndex: 0, op: slimOp(ops[0]), keyParam: first.keyParam, formatParam: first.formatParam, query: first.params, format: null };
  if (!call) return { ...base, ...fallback, status: licensed ? 'no-key' : 'license' };
  const tries = [];
  let n = 0;
  // 사람이 맞춘 값이 있으면 그것부터 불러 본다.
  const first0 = tuned?.query ? tunedRequest(ops[tuned.opIndex ?? 0], tuned) : null;
  const plan = [...(first0 ? [{ oi: tuned.opIndex ?? 0, reqs: [first0] }] : []), ...ops.slice(0, 6).map((op, oi) => ({ oi, reqs: candidateRequests(op, { now, pool }) }))];
  for (const { oi, reqs } of plan) {
    for (const req of reqs) {
      if (n++ >= MAX_TRIES) break;
      const r = await call(req);
      const big = r.body && r.body.length > MAX_BODY;
      tries.push({ op: oi, kind: big ? 'too-big' : r.kind, code: r.code ?? null, status: r.status ?? null, error: r.error ?? null });
      if (r.kind === 'key') return { ...base, ...fallback, status: licensed ? 'key' : 'license', tries };
      if (r.kind === 'success' && !big) {
        // 성공한 응답의 값은 다른 API의 빈 필수 변수를 채우는 데 쓴다(같은 실행 안에서도).
        if (pool && r.body) for (const [k, v] of valuePool([r.body])) if (!pool.has(k)) pool.set(k, v);
        const found = { opIndex: oi, op: slimOp(ops[oi]), keyParam: req.keyParam, formatParam: req.formatParam, query: req.params, format: r.format, tries };
        if (!licensed) return { ...base, ...found, status: 'license', shapeOk: true };
        if (urlLooksLikeKey(req.url)) return { ...base, ...found, status: 'key-like-url' };
        return { ...base, ...found, status: 'ok' };
      }
      if (pause) await new Promise((x) => setTimeout(x, pause));
    }
  }
  return { ...base, ...fallback, status: licensed ? reasonOf(tries) : 'license', tries };
}

/**
 * 활용 순위를 매긴다: 포털 페이지에서 읽은 활용신청 수가 많은 순(포털 목록의 "활용순"과 같은 기준).
 * 감시 등록부의 순서는 처음 손으로 넣은 API가 앞에 있어 순위로 쓰지 않는다. 수를 못 읽은 것은 맨 뒤.
 */
export function rankByApplyCount(list) {
  const sorted = [...list].sort((a, b) => (b.applyCount ?? -1) - (a.applyCount ?? -1) || a.portalId - b.portalId);
  return sorted.map((e, i) => ({ ...e, rank: i + 1 }));
}

export function loadCatalog(file = CATALOG_FILE) {
  if (!existsSync(file)) return [];
  return JSON.parse(readFileSync(file, 'utf8'));
}

async function main() {
  const args = process.argv.slice(2);
  const only = (args.find((a) => a.startsWith('--only'))?.split('=')[1] ?? args[args.indexOf('--only') + 1] ?? '').split(',').filter((x) => /^\d+$/.test(x)).map(Number);
  const retry = args.includes('--retry');
  const refresh = args.includes('--refresh-pages');
  const key = (process.env.DATA_GO_KR_KEY ?? '').trim();
  const enc = key ? (/%[0-9A-Fa-f]{2}/.test(key) ? key : encodeURIComponent(key)) : null;

  const registry = JSON.parse(readFileSync(join(ROOT, 'watch', 'apis.json'), 'utf8')).filter((x) => x.portalId);
  const curatedByWatch = new Map(loadDefs().map((d) => [d.watchId, d.id]));
  const prev = new Map(loadCatalog().map((e) => [e.portalId, e]));
  let calls = 0;
  const call = enc ? async (req) => {
    calls++;
    try {
      const r = await fetch(queryOf(req, enc), { headers: { accept: '*/*', 'accept-encoding': 'identity', 'user-agent': 'Mozilla/5.0 (public-api-gallery)' }, signal: AbortSignal.timeout(20000) });
      const body = scrubKey((await readText(r)).slice(0, MAX_BODY + 1), [key]);
      return { ...classify(r.status, r.headers.get('content-type'), body), body };
    } catch (e) { return { kind: 'net', error: e?.cause?.code ?? e?.name ?? 'error' }; }
  } : null;

  const todo = registry.map((entry, i) => ({ entry, rank: i + 1 }))
    .filter(({ entry }) => (only.length ? only.includes(entry.portalId) : true))
    .filter(({ entry }) => !retry || prev.get(entry.portalId)?.status !== 'ok');
  // 지금까지 받은 실제 응답(data/*/ok.json)에서 필드 값 모음을 만든다. 예시 값이 없는 필수 변수를 채운다.
  const pool = valuePool(readdirSync(join(ROOT, 'data')).flatMap((d) => {
    const f = join(ROOT, 'data', d, 'ok.json');
    try { const s = JSON.parse(readFileSync(f, 'utf8')); return s.skeleton ? [] : [s.body]; } catch { return []; }
  }));
  const tuned = loadTuned();
  const out = new Map(prev);
  let idx = 0;
  const worker = async () => {
    while (idx < todo.length) {
      const { entry, rank } = todo[idx++];
      try {
        const html = await portalPage(entry.portalId, refresh);
        const fragments = await legacyFragments(entry.portalId, html, refresh);
        const odcloud = /infuser\.odcloud\.kr/.test(html) ? await odcloudSwagger(entry.portalId, html, refresh) : null;
        const e = await discoverOne({ entry, rank, html, fragments, odcloud, curated: curatedByWatch.get(entry.id), call, pool, tuned: tuned[entry.portalId] });
        out.set(entry.portalId, e);
      } catch (err) {
        out.set(entry.portalId, { rank, portalId: entry.portalId, watchId: entry.id, title: entry.name, status: 'no-spec', error: scrubKey(String(err.message), [key]).slice(0, 120) });
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  // 활용신청 수 순으로 순위를 매겨 쓰고, 등록부에서 빠진 것은 지운다.
  const live = new Set(registry.map((e) => e.portalId));
  const list = rankByApplyCount([...out.values()].filter((e) => live.has(e.portalId)));
  mkdirSync(join(ROOT, 'auto'), { recursive: true });
  writeFileSync(CATALOG_FILE, scrubKey(JSON.stringify(list, null, 2), [key]) + '\n');
  const count = {};
  for (const e of list) count[e.status] = (count[e.status] ?? 0) + 1;
  console.log(`카탈로그: ${list.length}개 (${Object.entries(count).map(([k, v]) => `${k} ${v}`).join(', ')}), 이번에 원본 호출 ${calls}번`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

// 정의된 샘플을 한 번씩 호출해 data/<api>/<sample>.json 으로 저장한다.
// 쓰는 법: DATA_GO_KR_KEY=... node src/fetch.js [api-id ...] [--all] [--auto-only] [--curated-only]
//   손으로 정리한 API(apis/*.json)는 매번 모두 받는다.
//   자동 페이지(auto/catalog.json)는 일주일에 한 번씩 나눠 받는다: 활용 순위 % 7 이 오늘 요일(한국 시간)과 같은 것과,
//   아직 받은 적 없는 샘플이 있는 것만. --all 이면 전부, API id 를 주면 그것만.
// 키는 화면·로그·저장 파일 어디에도 남기지 않는다. 저장 직전에 한 번 더 검사하고, 걸리면 저장하지 않는다.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadDefs, validateDef, buildRequest, kstParts, DATA_DIR } from './defs.js';
import { loadAutoDefs, maskForBody, skeleton, maskKeyLike } from './auto/defs.js';
import { classify } from './auto/discover.js';
import { MAX_BODY } from './auto/catalog.js';
import { scrubKey, maskPrivate, findLeaks } from './scrub.js';
import { refreshLedger, kstDate } from './shape.js';
import { readText } from './decode.js';

export const FAKE_KEY = 'THIS-IS-NOT-A-REAL-KEY';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 받은 본문을 저장할 모양으로 바꾼다. 키를 지우고 개인정보 필드를 가린다. */
export function toSnapshot({ def, sample, req, status, contentType, body, now, keys }) {
  const clean = (t) => maskPrivate(scrubKey(t, keys), def.mask ?? []);
  return {
    api: def.id,
    sample: sample.id,
    fetchedAt: now.toISOString(),
    request: { method: req.method, url: req.maskedUrl, body: req.body == null ? null : clean(req.body) },
    status,
    contentType: contentType ?? null,
    masked: def.mask ?? [],
    body: clean(body),
  };
}

export async function fetchSample(def, sample, { key, now = new Date(), fetchImpl = fetch } = {}) {
  const useKey = sample.fakeKey ? FAKE_KEY : key;
  const req = buildRequest(def, sample, { key: useKey, now });
  const init = { method: req.method, redirect: 'error', signal: AbortSignal.timeout(20000), headers: { accept: '*/*', 'accept-encoding': 'identity' } }; // 압축을 깨뜨려 보내는 서버가 있다(중소기업은행)
  if (req.body != null) { init.body = req.body; init.headers['content-type'] = 'application/json'; }
  let res;
  try {
    res = await fetchImpl(req.url, init);
  } catch (err) {
    // fetch 예외 메시지에 주소가 섞일 수 있어 원인 이름만 남긴다.
    return { ok: false, reason: `연결 실패 (${err?.cause?.code ?? err?.name ?? '알 수 없음'})` };
  }
  const body = await readText(res);
  // 자동 페이지는 문서에 없는 연락처 필드도 응답에서 찾아 가린다.
  const mdef = def.auto ? { ...def, mask: [...new Set([...(def.mask ?? []), ...maskForBody(body)])] } : def;
  const snap = toSnapshot({ def: mdef, sample, req, status: res.status, contentType: res.headers.get('content-type'), body, now, keys: [key, FAKE_KEY] });
  if (sample.accept) {
    // 자동 페이지: 정규식 대신 응답 판정(src/auto/discover.js 의 classify)으로 본다.
    const c = classify(res.status, res.headers.get('content-type'), snap.body);
    const want = sample.accept === 'any' ? c.format !== 'html' || snap.body.length < 20000
      : sample.accept === 'success' ? c.kind === 'success' : c.kind !== 'success' && c.format !== 'html';
    if (!want || snap.body.length > MAX_BODY) return { ok: false, reason: `기대한 응답이 아님 (${c.kind}, HTTP ${res.status}, 코드 ${c.code ?? '-'}, ${snap.body.length}자)` };
  } else if (!new RegExp(sample.expect).test(snap.body)) {
    return { ok: false, reason: `기대한 모양이 아님 (HTTP ${res.status}, ${snap.body.length}자, 앞부분: ${snap.body.slice(0, 160).replace(/\s+/g, ' ')})` };
  }
  // 자동 페이지: 필드 규칙으로 못 가린 "키처럼 긴 값"(파일 내려받기 토큰 등)은 저장 전에 가린다. 유출 검사는 그대로 둔다.
  if (def.auto) snap.body = maskKeyLike(snap.body);
  // 이용 조건이 공공누리 제2~4유형인 API: 값을 모두 지우고 구조만 저장한다(원문은 어디에도 남기지 않는다).
  if (def.skeleton) { snap.body = skeleton(snap.body); snap.skeleton = true; }
  const leaks = findLeaks(JSON.stringify(snap), [key]);
  if (leaks.length) return { ok: false, reason: `저장 중단: ${leaks.join(', ')}` };
  return { ok: true, snap };
}

/** 오늘(한국 시간) 받을 자동 페이지인지. 활용 순위를 7로 나눈 나머지가 요일과 같거나, 받은 적 없는 샘플이 있으면. */
export function dueToday(def, now = new Date(), dataDir = DATA_DIR) {
  const p = kstParts(now);
  const weekday = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  if (def.rank % 7 === weekday) return true;
  return def.samples.some((s) => !existsSync(join(dataDir, def.id, `${s.id}.json`)));
}

async function fetchDef(def, { key, now, log }) {
  mkdirSync(join(DATA_DIR, def.id), { recursive: true });
  for (const sample of def.samples) {
    // manual: 다시 만들 수 없는 응답(서버 장애 등). 받아 둔 것을 그대로 둔다.
    if (sample.manual) continue;
    const r = await fetchSample(def, sample, { key, now });
    const file = join(DATA_DIR, def.id, `${sample.id}.json`);
    if (r.ok) {
      writeFileSync(file, JSON.stringify(r.snap, null, 2) + '\n');
      console.log(`받음  ${def.id}/${sample.id}  HTTP ${r.snap.status}  ${r.snap.body.length}자`);
      log.push({ api: def.id, sample: sample.id, ok: true, status: r.snap.status });
    } else {
      const kept = existsSync(file);
      const reason = scrubKey(r.reason, [key]);
      console.log(`실패  ${def.id}/${sample.id}  ${reason}${kept ? '  (이전 응답 유지)' : ''}`);
      log.push({ api: def.id, sample: sample.id, ok: false, reason, keptPrevious: kept });
    }
    await sleep(def.auto ? 200 : 400);
  }
  // 받은 JSON 응답의 필드 경로를 구조 기록에 합친다. 새 필드가 생기면 화면 "상태"에 날짜와 함께 나온다.
  const ledger = refreshLedger(def);
  const ev = ledger.events.find((e) => e.date === kstDate(now.toISOString()));
  if (ev) console.log(`구조  ${def.id}  처음 본 필드 ${ev.added.length}개, 처음 본 타입 ${ev.typeChanges.length}개`);
}

async function main() {
  const key = (process.env.DATA_GO_KR_KEY ?? '').trim();
  if (!key) {
    console.error('DATA_GO_KR_KEY 환경 변수가 없습니다. 저장된 응답은 그대로 두고 끝냅니다.');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const only = args.filter((a) => !a.startsWith('--'));
  const now = new Date();
  const curated = args.includes('--auto-only') ? [] : loadDefs().filter((d) => only.length === 0 || only.includes(d.id));
  const autos = args.includes('--curated-only') ? [] : loadAutoDefs()
    .filter((d) => (only.length ? only.includes(d.id) : args.includes('--all') || dueToday(d, now)));
  const defs = [...curated, ...autos];
  const bad = defs.flatMap(validateDef);
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }

  const log = [];
  for (const def of curated) await fetchDef(def, { key, now, log });
  // 자동 페이지는 서로 다른 기관 서버라 4개씩 함께 받는다. 한 API 안의 샘플은 차례로 받는다.
  let i = 0;
  const worker = async () => { while (i < autos.length) await fetchDef(autos[i++], { key, now, log }); };
  await Promise.all(Array.from({ length: 4 }, worker));
  // 실패 수는 기록에서 센다(함께 받는 동안 "failed += await" 로 세면 서로 덮어써서 틀린다).
  const failed = log.filter((x) => !x.ok).length;

  // 이번에 받지 않은 API의 기록은 지우지 않는다.
  const logFile = join(DATA_DIR, 'fetch-log.json');
  const fetched = new Set(defs.map((d) => d.id));
  let prev = [];
  if (existsSync(logFile)) {
    try { prev = JSON.parse(readFileSync(logFile, 'utf8')).results.filter((x) => !fetched.has(x.api)); } catch { prev = []; }
  }
  writeFileSync(logFile, JSON.stringify({ ranAt: now.toISOString(), results: [...prev, ...log] }, null, 2) + '\n');
  console.log(`끝: API ${defs.length}개(손으로 정리 ${curated.length}, 자동 ${autos.length}), 샘플 ${log.length - failed}개 받음, ${failed}개 실패`);
  // 실패가 있어도 이전 응답으로 사이트는 만들 수 있으므로 종료 코드는 0. 전부 실패면 1.
  if (log.length && failed === log.length) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

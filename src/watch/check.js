// 등록된 프로브를 모두 실행하고, 이전 상태와 비교해 달라진 점을 이벤트로 남긴다.
import { evaluate } from './evaluate.js';
import { runProbe, mapLimit } from './probe.js';
import { paths, readJson, writeJson, readLines, appendLines, writeLines, flattenProbes, useScrubber } from './store.js';
import { makeScrubber, secretsFromEnv } from './redact.js';
import { withAutoProbes } from './auto.js';
import { loadCatalog } from '../auto/catalog.js';

const CONCURRENCY = 6;
const HISTORY_DAYS = 90;
const MAX_EVENTS = 2000;
// 문서 페이지와 자동으로 붙인 호출 점검(src/watch/auto.js)은 하루에 한 번만 본다. 원본에 보내는 요청과 기록 크기를 줄인다.
const PAGE_EVERY_MS = 20 * 3600 * 1000;

const apis = withAutoProbes(await readJson(paths.apis, []), loadCatalog());
const probes = flattenProbes(apis);
// 키 값은 파일에도 로그에도 남기지 않는다. 프로브가 이미 지우지만 쓰기 직전에 한 번 더 지운다.
const scrub = makeScrubber(secretsFromEnv(apis));
useScrubber(scrub);
const state = await readJson(paths.state, {});
const events = await readJson(paths.events, []);
const now = Date.now();
const stamp = new Date(now).toISOString();

const due = probes.filter(({ key, probe }) => {
  if (probe.kind !== 'page' && !probe.auto) return true;
  const last = Date.parse(state[key]?.checkedAt ?? '');
  return !(now - last < PAGE_EVERY_MS);
});
const results = await mapLimit(due, CONCURRENCY, ({ probe }) => runProbe(probe));

const historyRows = [];
const fresh = [];
due.forEach(({ key, api, probe }, i) => {
  const result = results[i];
  const out = evaluate(state[key], result, now);
  state[key] = out.state;
  for (const ev of out.events) fresh.push({ time: stamp, api: api.id, probe: probe.id, ...ev });
  if (result.skipped) return; // 호출하지 않은 것은 가동률 기록에 넣지 않는다.
  historyRows.push({
    t: stamp,
    k: key,
    // 응답이 왔고 5xx가 아니며, 정상 응답이어야 할 자리에 오류 응답이 온 것도 아니어야 한다.
    ok: !result.error && result.status < 500 && !result.apiError,
    s: result.status ?? null,
    ms: result.ms,
  });
});

// 등록부에서 빠진 프로브의 상태는 지운다.
const live = new Set(probes.map((p) => p.key));
for (const key of Object.keys(state)) if (!live.has(key)) delete state[key];

await writeJson(paths.state, state);
await writeJson(paths.events, [...fresh, ...events].slice(0, MAX_EVENTS));
await appendLines(paths.history, historyRows);

// 오래된 기록은 버린다.
const rows = await readLines(paths.history);
const cutoff = now - HISTORY_DAYS * 24 * 3600 * 1000;
const kept = rows.filter((r) => Date.parse(r.t) >= cutoff);
if (kept.length !== rows.length) await writeLines(paths.history, kept);

const failed = results.filter((r) => r.error).length;
const skipped = results.filter((r) => r.skipped).length;
const denied = results.filter((r) => r.apiError).length;
console.log(`프로브 ${due.length}개 확인(${probes.length - due.length}개는 하루 한 번이라 건너뜀), 응답 실패 ${failed}개, 오류 응답 ${denied}개, 키 없음 ${skipped}개, 새 이벤트 ${fresh.length}개`);
for (const ev of fresh) console.log(scrub(`  [${ev.kind}] ${ev.api}/${ev.probe} ${JSON.stringify(ev.detail)}`));

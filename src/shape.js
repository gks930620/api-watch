// 응답 구조 기록. 받은 JSON 응답에 나온 필드 경로와 타입을 API마다 data/<api>/_shape.json 에 쌓는다.
// 값은 보지 않는다. "언제 처음 봤나, 언제 마지막으로 봤나, 어떤 타입으로 왔나"만 적는다.
// 처음 만들 때 있던 경로는 기준선이고, 그 뒤에 처음 나타난 경로·타입만 변화(events)로 남긴다.
// 쓰는 법: node src/shape.js [api-id ...]   (저장된 응답으로 기록을 다시 맞춘다. 원본을 부르지 않는다)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadDefs, kstParts, DATA_DIR } from './defs.js';
import { xmlShape } from './watch/fingerprint.js';

export const SHAPE_FILE = '_shape.json';
/** 이 날수보다 오래 안 보인 경로를 "요즘 안 보임"으로 친다. */
export const STALE_DAYS = 7;

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** JSON 값 → Map(경로 → Set(타입)). 배열 원소는 경로에 [] 를 붙여 하나로 모은다. */
export function shapeOf(value, path = '$', out = new Map()) {
  const t = typeOf(value);
  if (!out.has(path)) out.set(path, new Set());
  out.get(path).add(t);
  if (t === 'array') for (const x of value) shapeOf(x, `${path}[]`, out);
  else if (t === 'object') for (const [k, x] of Object.entries(value)) shapeOf(x, `${path}.${k}`, out);
  return out;
}

export const kstDate = (iso) => {
  const p = kstParts(new Date(iso));
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
};

export function emptyLedger(api) {
  return { api, since: null, paths: {}, events: [] };
}

/**
 * 응답 하나의 구조를 기록에 합친다. 기록을 고쳐 돌려준다.
 * 기준선(since)과 같은 날 본 것은 변화로 치지 않는다. 같은 것을 여러 번 합쳐도 결과가 같다.
 */
export function mergeShape(ledger, json, date, sampleId) {
  if (!ledger.since) ledger.since = date;
  const baseline = date <= ledger.since;
  const added = [];
  const typeChanges = [];
  for (const [path, types] of json instanceof Map ? json : shapeOf(json)) {
    const rec = ledger.paths[path];
    if (!rec) {
      ledger.paths[path] = { types: [...types].sort(), firstSeen: date, lastSeen: date };
      if (!baseline) added.push(path);
      continue;
    }
    for (const t of types) {
      if (rec.types.includes(t)) continue;
      rec.types = [...rec.types, t].sort();
      if (!baseline) typeChanges.push({ path, type: t });
    }
    if (date < rec.firstSeen) rec.firstSeen = date;
    if (date > rec.lastSeen) rec.lastSeen = date;
  }
  if (added.length || typeChanges.length) {
    let ev = ledger.events.find((e) => e.date === date);
    if (!ev) { ev = { date, added: [], typeChanges: [], samples: [] }; ledger.events.push(ev); }
    ev.added = [...new Set([...ev.added, ...added])].sort();
    for (const c of typeChanges) if (!ev.typeChanges.some((x) => x.path === c.path && x.type === c.type)) ev.typeChanges.push(c);
    if (sampleId && !ev.samples.includes(sampleId)) ev.samples.push(sampleId);
    ledger.events.sort((a, b) => a.date.localeCompare(b.date));
  }
  return ledger;
}

/** 마지막으로 본 날이 최신 수집일보다 STALE_DAYS 넘게 오래된 경로. */
export function stalePaths(ledger) {
  const dates = Object.values(ledger.paths).map((p) => p.lastSeen);
  if (!dates.length) return [];
  const latest = dates.sort().at(-1);
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  return Object.entries(ledger.paths)
    .filter(([, p]) => days(p.lastSeen, latest) > STALE_DAYS)
    .map(([path, p]) => ({ path, lastSeen: p.lastSeen }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function loadLedger(apiId, dataDir = DATA_DIR) {
  const f = join(dataDir, apiId, SHAPE_FILE);
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
}

/** 저장된 JSON 응답 전부를 기록에 합쳐 파일로 쓴다. 받은 날짜 순으로 합친다. */
export function refreshLedger(def, dataDir = DATA_DIR) {
  const ledger = loadLedger(def.id, dataDir) ?? emptyLedger(def.id);
  const snaps = [];
  const xmls = [];
  for (const s of def.samples) {
    // manual(다시 받지 않는 장애 응답)은 API의 평소 구조가 아니므로 뺀다.
    if (s.manual) continue;
    const f = join(dataDir, def.id, `${s.id}.json`);
    if (!existsSync(f)) continue;
    try {
      const snap = JSON.parse(readFileSync(f, 'utf8'));
      const date = kstDate(snap.fetchedAt);
      const text = String(snap.body ?? '').trimStart();
      if (/^[[{]/.test(text)) { if (s.format === 'json') snaps.push({ id: s.id, date, json: JSON.parse(text) }); }
      else if (/^</.test(text) && !/^<!doctype html|^<html[\s>]/i.test(text)) xmls.push({ id: s.id, date, json: new Map(Object.keys(xmlShape(text)).map((p) => [p, new Set(['xml'])])) });
    } catch { /* 읽지 못하는 본문은 건너뛴다 */ }
  }
  snaps.sort((a, b) => a.date.localeCompare(b.date));
  for (const s of snaps) mergeShape(ledger, s.json, s.date, s.id);
  // XML은 따로 쌓는다. 같은 API라도 경로 표기가 다르고, 타입이 없다.
  if (xmls.length) {
    ledger.xml ??= { since: null, paths: {}, events: [] };
    xmls.sort((a, b) => a.date.localeCompare(b.date));
    for (const s of xmls) mergeShape(ledger.xml, s.json, s.date, s.id);
  }
  if (snaps.length || xmls.length) writeFileSync(join(dataDir, def.id, SHAPE_FILE), JSON.stringify(ledger, null, 2) + '\n');
  return ledger;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const only = process.argv.slice(2);
  const { loadAutoDefs } = await import('./auto/defs.js');
  for (const def of [...loadDefs(), ...loadAutoDefs()].filter((d) => only.length === 0 || only.includes(d.id))) {
    const l = refreshLedger(def);
    console.log(`${def.id}: 경로 ${Object.keys(l.paths).length}개, XML ${Object.keys(l.xml?.paths ?? {}).length}개, 기준선 ${l.since ?? '없음'}, 변화 ${l.events.length}번`);
  }
}

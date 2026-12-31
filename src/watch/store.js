import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 프로젝트 맨 위 폴더. 이 파일은 src/watch/ 에 있다.
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// 시험 삼아 돌릴 때 실제 기록을 건드리지 않도록 폴더를 환경 변수로 바꿀 수 있다.
const DATA = resolve(ROOT, process.env.API_WATCH_DATA_DIR || 'data');
export const paths = {
  apis: resolve(ROOT, 'watch', 'apis.json'),
  state: resolve(DATA, 'state.json'),
  events: resolve(DATA, 'events.json'),
  history: resolve(DATA, 'history.jsonl'),
  // 사이트 전체(응답 모음 + 상태판)가 나오는 폴더. 상태판은 그 안의 status/ 에 들어간다.
  siteDir: resolve(ROOT, process.env.API_WATCH_SITE_DIR || 'site'),
  postsDir: resolve(ROOT, 'content/posts'),
};

// 파일에 쓰기 직전에 거치는 마지막 방어선. check.js와 build.js가 키를 지우는 함수를 등록한다.
let scrub = (text) => text;
export function useScrubber(fn) {
  scrub = fn;
}

export async function writeText(file, text) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, scrub(text), 'utf8');
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export async function writeJson(file, value) {
  await writeText(file, JSON.stringify(value, null, 2) + '\n');
}

export async function readLines(file) {
  try {
    const text = await readFile(file, 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

export async function appendLines(file, rows) {
  if (rows.length === 0) return;
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, scrub(rows.map((r) => JSON.stringify(r)).join('\n') + '\n'), 'utf8');
}

export async function writeLines(file, rows) {
  await writeText(file, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
}

/** 등록부의 API와 프로브를 한 줄씩 펼친다. */
export function flattenProbes(apis) {
  return apis.flatMap((api) =>
    (api.probes ?? []).map((probe) => ({ key: `${api.id}/${probe.id}`, api, probe })),
  );
}

// 공개되는 폴더(data/, site/, content/)와 등록부·정의에 키가 남아 있으면 실패한다.
// data/ 에는 감시 기록과 응답 모음의 저장 응답이, site/ 에는 응답 모음과 상태판(status/)이 함께 들어 있다.
// GitHub Actions에서는 점검과 빌드를 마친 뒤, 커밋과 배포 전에 이 테스트를 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { ROOT, paths } from '../../src/watch/store.js';
import { findLeaks, secretsFromEnv, makeScrubber } from '../../src/watch/redact.js';

async function walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const files = [];
  for (const e of entries) {
    const full = resolve(dir, e.name);
    if (e.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

const apis = JSON.parse(await readFile(paths.apis, 'utf8'));
// 환경 변수에 키가 있으면(로컬 실행, Actions) 그 값 자체도 찾는다. DATA_GO_KR_KEY는 등록부와 상관없이 항상 본다.
const secrets = [...new Set([...secretsFromEnv(apis), process.env.DATA_GO_KR_KEY].filter(Boolean))];
const scrub = makeScrubber(secrets);

for (const dir of [dirname(paths.state), paths.siteDir, resolve(ROOT, 'content')]) {
  test(`키 유출 검사: ${relative(ROOT, dir) || dir}`, async () => {
    const files = await walk(dir);
    const problems = [];
    for (const file of files) {
      const text = await readFile(file, 'utf8');
      for (const leak of findLeaks(text, secrets)) {
        // 실패 메시지에도 값은 싣지 않는다. 위치와 종류만 알린다.
        const line = text.slice(0, leak.index).split('\n').length;
        problems.push(`${relative(ROOT, file)}:${line} ${leak.type}`);
      }
    }
    assert.deepEqual(problems.map(scrub), []);
  });
}

test('키 유출 검사: 감시 등록부, 응답 모음 정의, README, 워크플로에 키 값이 적혀 있지 않다', async () => {
  const files = [paths.apis, ...(await walk(resolve(ROOT, 'apis'))), resolve(ROOT, 'README.md'), ...(await walk(resolve(ROOT, '.github')))];
  const problems = [];
  for (const file of files) {
    const text = (await readFile(file, 'utf8')).replace(/=\$\{[A-Z0-9_]+\}/g, "=***");
    for (const leak of findLeaks(text, secrets)) problems.push(`${relative(ROOT, file)} ${leak.type}`);
  }
  assert.deepEqual(problems, []);
});

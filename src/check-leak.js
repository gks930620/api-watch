// data/ 와 site/ 의 모든 파일에서 키가 새지 않았는지 본다. 하나라도 걸리면 종료 코드 1.
// DATA_GO_KR_KEY 가 있으면 그 값(원문·인코딩 한 번·두 번)도 찾는다. 없으면 "serviceKey=가리지 않은 값" 꼴만 찾는다.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, DATA_DIR, SITE_DIR } from './defs.js';
import { findLeaks } from './scrub.js';

export function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}

/** 문제 목록을 돌려준다. [{file, problems}] */
export function checkDirs(dirs, keys = []) {
  const found = [];
  let count = 0;
  for (const dir of dirs) {
    for (const file of listFiles(dir)) {
      count++;
      const problems = findLeaks(readFileSync(file, 'utf8'), keys);
      if (problems.length) found.push({ file: relative(ROOT, file), problems });
    }
  }
  return { count, found };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const key = (process.env.DATA_GO_KR_KEY ?? '').trim();
  const { count, found } = checkDirs([DATA_DIR, SITE_DIR], key ? [key] : []);
  if (found.length) {
    for (const f of found) console.error(`누출: ${f.file} — ${f.problems.join(', ')}`);
    process.exit(1);
  }
  console.log(`키 누출 검사 통과: 파일 ${count}개${key ? ' (실제 키 값 포함 검사)' : ' (키 값 없이 꼴만 검사)'}`);
}

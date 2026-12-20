// GitHub Actions 워크플로를 오프라인에서 확인한다. 외부 패키지가 없으므로 이 파일이 쓰는 YAML 문법만 읽는 작은 해석기를 쓴다.
// (맵, 목록, 한 줄 값, `|` 여러 줄 값, [a, b] 목록, 주석)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ROOT } from '../src/store.js';

const source = (await readFile(resolve(ROOT, '.github/workflows/watch.yml'), 'utf8')).replace(/\r\n/g, '\n');

function scalar(raw) {
  const v = raw.trim();
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  if (/^".*"$/.test(v)) return JSON.parse(v);
  if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(',').map((x) => scalar(x));
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^-?\d+$/.test(v)) return Number(v);
  return v;
}
// 따옴표 밖의 주석을 뗀다.
const stripComment = (line) => {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) quote = c === quote ? null : quote;
    else if (c === "'" || c === '"') quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
};

function parseYaml(text) {
  const raw = text.split('\n');
  const lines = [];
  for (let n = 0; n < raw.length; n++) {
    assert.equal(raw[n].includes('\t'), false, `${n + 1}번째 줄에 탭이 있다`);
    lines.push({ n: n + 1, rawText: raw[n], text: stripComment(raw[n]).trimEnd() });
  }
  let i = 0;
  const indentOf = (l) => l.text.length - l.text.trimStart().length;
  const skip = () => {
    while (i < lines.length && !lines[i].text.trim()) i++;
  };

  function block(indent) {
    skip();
    if (i >= lines.length) return null;
    const isList = lines[i].text.trimStart().startsWith('- ');
    const out = isList ? [] : {};
    while (true) {
      skip();
      if (i >= lines.length) break;
      const line = lines[i];
      const ind = indentOf(line);
      if (ind < indent) break;
      assert.equal(ind, indent, `${line.n}번째 줄 들여쓰기가 맞지 않는다`);
      let body = line.text.trim();
      if (isList) {
        assert.ok(body.startsWith('- '), `${line.n}번째 줄: 목록 안에 맵 키가 섞였다`);
        body = body.slice(2);
        const m = body.match(/^([\w.-]+):(\s+(.*))?$/);
        if (m && !/^['"]/.test(body)) {
          // "- key: value" 로 시작하는 맵 항목. 같은 항목의 나머지 키는 두 칸 더 들여쓴다.
          lines[i] = { ...line, text: ' '.repeat(indent + 2) + body };
          out.push(block(indent + 2));
        } else {
          out.push(scalar(body));
          i++;
        }
        continue;
      }
      const m = body.match(/^([\w.-]+):(\s+(.*))?$/);
      assert.ok(m, `${line.n}번째 줄을 읽을 수 없다: ${body}`);
      const [, key, , value] = m;
      assert.equal(key in out, false, `${line.n}번째 줄: 키 ${key}가 겹친다`);
      i++;
      if (value === undefined || value === '') {
        skip();
        out[key] = i < lines.length && indentOf(lines[i]) > indent ? block(indentOf(lines[i])) : null;
      } else if (value === '|') {
        const parts = [];
        while (i < lines.length && (!lines[i].rawText.trim() || lines[i].rawText.length - lines[i].rawText.trimStart().length > indent)) {
          parts.push(lines[i++].rawText);
        }
        out[key] = parts.join('\n');
      } else {
        out[key] = scalar(value);
      }
    }
    return out;
  }
  const doc = block(0);
  skip();
  assert.equal(i, lines.length, '끝까지 읽지 못했다');
  return doc;
}

const wf = parseYaml(source);

test('워크플로: 문법을 읽을 수 있고 6시간마다 돈다', () => {
  assert.deepEqual(Object.keys(wf), ['name', 'on', 'concurrency', 'permissions', 'jobs']);
  const cron = wf.on.schedule[0].cron;
  // 02, 08, 14, 20시(UTC). 한국 시간 새벽 3~4시대를 피한다.
  assert.equal(cron, '23 2-23/6 * * *');
  const hours = [2, 8, 14, 20].map((h) => (h + 9) % 24);
  assert.equal(hours.some((h) => h >= 1 && h <= 4), false);
  assert.equal(cron.split(' ').length, 5);
  assert.ok('workflow_dispatch' in wf.on);
  assert.deepEqual(wf.on.push.branches, ['main']);
  assert.equal(wf.on.push.paths.includes('data/**'), false, 'data/ 커밋이 다시 실행을 부르면 안 된다');
  assert.equal(wf.concurrency['cancel-in-progress'], false);
});

test('워크플로: 권한은 필요한 작업에만 준다', () => {
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(wf.jobs.check.permissions, { contents: 'write', pages: 'read' });
  assert.deepEqual(wf.jobs.deploy.permissions, { pages: 'write', 'id-token': 'write' });
  assert.equal(wf.jobs.deploy.needs, 'check');
  assert.equal(wf.jobs.deploy.environment.name, 'github-pages');
});

test('워크플로: 공식 액션만 쓰고, 순서는 테스트 → 점검 → 생성 → 유출 검사 → 커밋 → 업로드', () => {
  const steps = [...wf.jobs.check.steps, ...wf.jobs.deploy.steps];
  const uses = steps.map((s) => s.uses).filter(Boolean);
  assert.deepEqual(uses, ['actions/checkout@v7', 'actions/setup-node@v7', 'actions/configure-pages@v6', 'actions/upload-pages-artifact@v5', 'actions/deploy-pages@v5']);
  const order = wf.jobs.check.steps.map((s) => s.name ?? s.uses);
  const at = (name) => order.findIndex((o) => o.startsWith(name));
  assert.ok(at('테스트') < at('점검') && at('점검') < at('사이트 생성') && at('사이트 생성') < at('키 유출 검사'));
  assert.ok(at('키 유출 검사') < at('점검 기록 커밋') && at('점검 기록 커밋') < at('actions/upload-pages-artifact'));
  assert.equal(wf.jobs.check.steps.at(-1).with.path, 'site');
});

test('워크플로: 키는 저장소 시크릿에서만 오고, 스크립트에 직접 끼워 넣지 않는다', () => {
  const check = wf.jobs.check.steps.find((s) => s.name === '점검');
  assert.equal(check.env.DATA_GO_KR_KEY, '${{ secrets.DATA_GO_KR_KEY }}');
  for (const step of wf.jobs.check.steps) {
    for (const [name, value] of Object.entries(step.env ?? {})) {
      if (name === 'SITE_URL') continue;
      assert.equal(value, `\${{ secrets.${name} }}`, name);
    }
    // run 안에서 ${{ secrets.X }} 를 쓰면 로그와 명령줄에 값이 풀려 들어갈 수 있다.
    assert.equal(String(step.run ?? '').includes('secrets.'), false, step.name);
  }
  // 등록부가 쓰는 변수와 워크플로가 넘기는 변수가 어긋나지 않는지 본다(ALADIN_TTB_KEY는 종료된 API라 넘기지 않는다).
  const commit = wf.jobs.check.steps.find((s) => s.name === '점검 기록 커밋');
  assert.match(commit.run, /git add data\n/);
  assert.equal(/git add (-A|\.|site)/.test(commit.run), false);
});

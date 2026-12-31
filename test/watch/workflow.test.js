// GitHub Actions 워크플로를 오프라인에서 확인한다. 외부 패키지가 없으므로 이 파일이 쓰는 YAML 문법만 읽는 작은 해석기를 쓴다.
// (맵, 목록, 한 줄 값, `|` 여러 줄 값, [a, b] 목록, 주석)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ROOT } from '../../src/watch/store.js';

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
// 응답 모음의 응답을 다시 받는 예약 줄. UTC 20:23 = 한국 시간 05:23.
const FETCH_CRON = '23 20 * * *';

test('워크플로: 문법을 읽을 수 있고 6시간마다 돈다', () => {
  assert.deepEqual(Object.keys(wf), ['name', 'on', 'concurrency', 'permissions', 'jobs']);
  // 예약은 두 줄이다. 02·08·14시(UTC)는 점검만, 20시(UTC, 한국 시간 05시)는 응답 받기까지 한다.
  const crons = wf.on.schedule.map((s) => s.cron);
  assert.deepEqual(crons, ['23 2,8,14 * * *', FETCH_CRON]);
  for (const cron of crons) assert.equal(cron.split(' ').length, 5);
  // 두 줄을 합치면 6시간 간격의 02, 08, 14, 20시(UTC)이고 모두 23분에 돈다.
  const utcHours = crons.flatMap((c) => c.split(' ')[1].split(',').map(Number)).sort((a, b) => a - b);
  assert.deepEqual(utcHours, [2, 8, 14, 20]);
  assert.deepEqual([...new Set(crons.map((c) => c.split(' ')[0]))], ['23']);
  for (const cron of crons) assert.deepEqual(cron.split(' ').slice(2), ['*', '*', '*']);
  // 한국 시간 새벽 3~4시대를 피한다.
  const hours = utcHours.map((h) => (h + 9) % 24);
  assert.deepEqual(hours, [11, 17, 23, 5]);
  assert.equal(hours.some((h) => h >= 1 && h <= 4), false);
  assert.ok('workflow_dispatch' in wf.on);
  assert.deepEqual(wf.on.push.branches, ['main']);
  assert.equal(wf.on.push.paths.some((p) => p.startsWith('data')), false, 'data/ 커밋이 다시 실행을 부르면 안 된다');
  // 코드, 감시 등록부, 응답 모음 정의, 글이 바뀌면 다시 만든다.
  for (const p of ['src/**', 'content/**', 'apis/**', 'watch/**', 'package.json', '.github/workflows/**']) assert.ok(wf.on.push.paths.includes(p), p);
  assert.equal(wf.concurrency['cancel-in-progress'], false);
});

test('워크플로: 이 저장소의 워크플로는 하나뿐이고, GitHub Pages에 배포하지 않는다 (사이트는 Railway가 띄운다)', async () => {
  const files = (await readdir(resolve(ROOT, '.github/workflows'))).filter((f) => /\.ya?ml$/.test(f));
  assert.deepEqual(files, ['watch.yml']);
  // Pages와 관련된 단계가 하나도 없고, 작업은 점검 하나다.
  const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
  assert.equal(steps.filter((s) => /pages/.test(String(s.uses ?? ''))).length, 0);
  assert.deepEqual(Object.keys(wf.jobs), ['check']);
});

test('워크플로: 권한은 필요한 작업에만 준다', () => {
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(wf.jobs.check.permissions, { contents: 'write' });
});

test('워크플로: 공식 액션만 쓰고, 순서는 테스트 → 점검 → 응답 받기 → 생성 → 유출 검사 → 커밋', () => {
  const steps = wf.jobs.check.steps;
  const uses = steps.map((s) => s.uses).filter(Boolean);
  assert.deepEqual(uses, ['actions/checkout@v7', 'actions/setup-node@v7']);
  const order = wf.jobs.check.steps.map((s) => s.name ?? s.uses);
  // 단계 이름에서 괄호 설명을 뗀 것으로 찾는다. "점검"이 "점검 기록 커밋"까지 붙잡지 않게 이름 전체가 같아야 한다.
  const label = (o) => o.replace(/\s*\(.*$/, '');
  const at = (name) => {
    const hits = order.filter((o) => label(o) === name || o.startsWith(`${name}@`));
    assert.equal(hits.length, 1, `"${name}" 단계는 하나여야 한다`);
    return order.indexOf(hits[0]);
  };
  assert.ok(at('테스트') < at('점검') && at('점검') < at('응답 받기') && at('응답 받기') < at('사이트 생성') && at('사이트 생성') < at('키 유출 검사'));
  // 유출 검사를 통과한 뒤에만 커밋하고, 커밋이 마지막 단계다.
  assert.ok(at('키 유출 검사') < at('점검 기록 커밋'));
  assert.equal(wf.jobs.check.steps.at(-1).name, '점검 기록 커밋');
});

test('워크플로: 단계가 부르는 npm 스크립트가 package.json에 있고, 맡은 일을 한다', async () => {
  const pkg = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8'));
  const step = (name) => wf.jobs.check.steps.find((s) => String(s.name ?? '').startsWith(name));
  const runs = { 테스트: 'npm test', 점검: 'npm run watch', '응답 받기': 'npm run fetch', '사이트 생성': 'npm run build', '키 유출 검사': 'npm run leak' };
  for (const [name, run] of Object.entries(runs)) assert.equal(step(name).run, run, name);
  assert.equal(pkg.scripts.watch, 'node src/watch/check.js');
  assert.equal(pkg.scripts.fetch, 'node src/fetch.js');
  assert.equal(pkg.scripts.build, 'node src/build.js');
  // 유출 검사는 두 쪽 것을 모두 돌린다. 앞의 것이 실패하면 뒤의 것도 돌지 않고 실패로 끝난다.
  assert.equal(pkg.scripts.leak, 'node src/check-leak.js && node --test test/watch/leak.test.js');
  assert.equal('check' in pkg.scripts, false, '뜻이 둘이던 check 는 watch(점검)와 leak(유출 검사)로 나눴다');
});

test('워크플로: 응답 받기는 하루 한 번(한국 시간 05:23)과 수동 실행에서만 돌고, 실패해도 커밋은 계속된다', () => {
  const steps = wf.jobs.check.steps;
  const fetchStep = steps.find((s) => String(s.name ?? '').startsWith('응답 받기'));
  // 조건에 적힌 cron 글자가 예약 줄과 똑같아야 한다. 다르면 조건이 한 번도 참이 되지 않는다.
  assert.equal(fetchStep.if, `github.event_name == 'workflow_dispatch' || github.event.schedule == '${FETCH_CRON}'`);
  assert.ok(wf.on.schedule.some((s) => s.cron === FETCH_CRON));
  assert.equal((Number(FETCH_CRON.split(' ')[1]) + 9) % 24, 5);
  assert.equal(fetchStep['continue-on-error'], true);
  assert.deepEqual(fetchStep.env, { DATA_GO_KR_KEY: '${{ secrets.DATA_GO_KR_KEY }}' });
  // 실패해도 넘어가는 단계는 응답 받기뿐이다. 테스트, 점검, 생성, 유출 검사, 커밋은 실패하면 멈춘다.
  const lenient = steps.filter((s) => s['continue-on-error']).map((s) => s.name);
  assert.deepEqual(lenient, [fetchStep.name]);
  // 조건이 붙은 단계도 응답 받기뿐이다. 점검, 생성, 유출 검사, 커밋은 언제나 돈다.
  const conditional = steps.filter((s) => 'if' in s).map((s) => s.name);
  assert.deepEqual(conditional, [fetchStep.name]);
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
  // 유출 검사는 점검이 받는 키를 모두 받아야 그 값들을 찾을 수 있다.
  const leak = wf.jobs.check.steps.find((s) => String(s.name ?? '').startsWith('키 유출 검사'));
  assert.deepEqual(Object.keys(leak.env).sort(), Object.keys(check.env).sort());
  // 등록부가 쓰는 변수와 워크플로가 넘기는 변수가 어긋나지 않는지 본다(ALADIN_TTB_KEY는 종료된 API라 넘기지 않는다).
  const commit = wf.jobs.check.steps.find((s) => s.name === '점검 기록 커밋');
  assert.match(commit.run, /git add data\n/);
  assert.equal(/git add (-A|\.|site)/.test(commit.run), false);
});

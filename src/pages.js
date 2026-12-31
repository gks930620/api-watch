// 페이지별 HTML. 정의(apis/)와 저장 응답(data/)만 읽는다.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildRequest, kstStamp, ROOT, DATA_DIR } from './defs.js';
import { allCode, maskedUrl } from './codegen.js';
import { renderDemo, esc } from './demos.js';
import { pretty, highlight, codebox, page } from './render.js';
import { loadLedger, stalePaths, STALE_DAYS } from './shape.js';
import { LABELS as HEALTH_LABEL } from './watch/report.js';
import { autoPitfalls, observedTypes, requestLooksLikeKey } from './auto/defs.js';
import { REASONS } from './auto/catalog.js';

// 감시 상태 → 칩 색. 접속 확인(gateway)은 색 없이 둔다.
const HEALTH_TONE = { ok: 'ok', doc: 'accent', denied: 'warn', nokey: 'warn', unknown: 'warn', error: 'err', down: 'err', ended: 'err' };

/** 정의의 watchId 로 감시 요약 한 줄을 찾는다. 감시 대상에 없으면 null. */
export function watchRow(def, config) {
  return config.watch?.rows.get(def.watchId) ?? null;
}

/** 목록에 보이는 짧은 상태 칩. 상태판의 그 API 페이지로 간다. */
function healthChip(row) {
  return `<a class="chip ${HEALTH_TONE[row.health] ?? ''}" href="status/api/${esc(row.id)}.html" title="상태판에서 보기">지금 ${esc(HEALTH_LABEL[row.health])}</a>`;
}

/** API 페이지 "상태" 구역의 감시 결과. 사이트를 만든 때의 값이다. */
function healthBlock(def, row) {
  if (!row) return `<p class="notice">이 API는 아직 상태판의 감시 대상에 없다 (감시 id 자리: <code>${esc(def.watchId ?? def.id)}</code>).</p>`;
  const facts = [
    row.checkedAt ? `마지막 점검 <time datetime="${esc(row.checkedAt)}">${esc(kstStamp(new Date(row.checkedAt)))}</time>` : '아직 점검 기록이 없다',
    row.uptime === null ? null : `30일 가동률 ${row.uptime.toFixed(1)}%`,
    row.ms === null ? null : `응답 시간 ${esc(row.ms)} ms`,
    esc(row.depthLabel),
  ].filter(Boolean).map((t) => `<span>${t}</span>`).join('');
  return `<p class="sample-meta"><span class="chip ${HEALTH_TONE[row.health] ?? ''}">${esc(HEALTH_LABEL[row.health])}</span>${facts}<a href="../status/api/${esc(row.id)}.html">상태판에서 점검 기록과 감지된 변경 보기</a></p>
${row.apiError ? `<p class="evidence">마지막 점검에서 온 오류: <code>${esc(row.apiError)}</code></p>` : ''}<p class="muted">${def.auto ? '상태판이 하루 한 번 이 API(호출할 수 없는 것은 포털 문서 페이지)를 본 결과다.' : '상태판이 6시간마다 이 API를 한 번 불러 본 결과다.'} 위 값은 이 페이지를 만든 때의 것이고, 그 뒤의 변경은 <a href="../status/feed.xml">변경 알림 피드</a>에 올라온다.</p>`;
}

const TYPE_KO = { string: '글자', number: '숫자', boolean: '참·거짓', object: '객체', array: '배열', null: 'null' };
const KIND_LABEL = { success: '성공', empty: '결과 없음', error: '실패' };
const SECTIONS = [
  ['overview', '한눈에'], ['request', '요청'], ['response', '실제 응답'], ['fields', '필드 풀이'],
  ['failures', '실패 응답'], ['pitfalls', '함정'], ['code', '복사할 코드'], ['demo', '활용 예'], ['status', '상태'],
];
const LANGS = [['curl', 'curl'], ['java', 'Java'], ['python', 'Python'], ['javascript', 'JavaScript']];

// 저장 응답은 한 번 만들 때 여러 곳(목록, API 페이지, 오류 코드, 공통 함정, 원문 파일)에서 읽는다. 한 번만 읽도록 기억해 둔다.
const snapCache = new Map();
export function resetSnapshotCache() { snapCache.clear(); }
export function loadSnapshot(apiId, sampleId, dataDir = DATA_DIR) {
  const f = join(dataDir, apiId, `${sampleId}.json`);
  if (snapCache.has(f)) return snapCache.get(f);
  let snap = null;
  try { snap = JSON.parse(readFileSync(f, 'utf8')); } catch { snap = null; }
  snapCache.set(f, snap);
  return snap;
}

const ext = (sample) => (sample.format === 'xml' ? 'xml' : 'json');

export function loadContent() {
  return JSON.parse(readFileSync(join(ROOT, 'content', 'common-pitfalls.json'), 'utf8'));
}

/** 전통형 실패 응답에서 포털 오류 코드와 이름을 꺼낸다. 정상(00, 000)이거나 못 찾으면 null. */
export function errorCodeOf(def, sample, snap) {
  if (def.style !== 'traditional' || sample.kind === 'success' || !snap) return null;
  const m = /(?:returnReasonCode|resultCode)(?:"\s*:\s*"?|>)(\d{2,3})(?!\d)/.exec(snap.body ?? '');
  if (!m || /^0+$/.test(m[1])) return null;
  const name = /(?:errMsg|resultMsg)(?:"\s*:\s*"|>)([^"<]+)/.exec(snap.body)?.[1]?.trim() ?? '';
  return { code: m[1], name };
}

/** 오류 코드 → 그 코드를 실제로 받은 응답들. 오류 코드 표(content)에 있는 코드만. */
export function errorExamples(defs, content, dataDir = DATA_DIR) {
  const known = new Set(content.errorCodes.rows.map((r) => r[0]));
  const out = new Map();
  // 손으로 정리한 API를 먼저 싣고, 자동 페이지는 그 코드에서 아직 못 보인 모양(HTTP 상태·형식)만 더한다. 코드마다 10개까지.
  const ordered = [...defs.filter((d) => !d.auto), ...defs.filter((d) => d.auto)];
  for (const def of ordered) {
    for (const sample of def.samples) {
      const snap = loadSnapshot(def.id, sample.id, dataDir);
      const e = errorCodeOf(def, sample, snap);
      if (!e || !known.has(e.code)) continue;
      if (!out.has(e.code)) out.set(e.code, []);
      const list = out.get(e.code);
      if (def.auto && (list.length >= 10 || list.some((x) => x.snap.status === snap.status && x.sample.format === sample.format))) continue;
      list.push({ def, sample, snap, name: e.name });
    }
  }
  return out;
}

function samplePanel(def, sample, snap, prefix, errorCodes = new Set()) {
  const pid = `${prefix}-${sample.id}`;
  const title = `<h3 class="panel-title">${esc(sample.format.toUpperCase())} · ${esc(sample.label)}</h3>`;
  if (!snap) {
    return `<div class="panel" data-panel="${pid}">${title}<p class="notice">이 응답은 아직 받지 못했다. 받으면 여기에 실린다.</p></div>`;
  }
  const ok = snap.status >= 200 && snap.status < 300;
  const tone = ok ? (sample.kind === 'error' ? 'warn' : 'ok') : 'err';
  const masked = (snap.masked ?? []).length && sample.kind === 'success'
    ? `<p class="evidence">개인정보일 수 있는 값(${snap.masked.map(esc).join(', ')})은 "(가림)"으로 바꿨다. 그 밖에는 받은 그대로다.</p>` : '';
  const err = errorCodeOf(def, sample, snap);
  const errLink = err && errorCodes.has(err.code) ? `<a href="../errors/${esc(err.code)}.html">오류 코드 ${esc(err.code)} 풀이</a>` : '';
  return `<div class="panel" data-panel="${pid}">
${title}
<p class="sample-meta"><span class="chip ${tone}">HTTP ${esc(snap.status)}</span><span class="chip">${esc(KIND_LABEL[sample.kind])}</span><span>받은 날짜 <time datetime="${esc(snap.fetchedAt)}">${esc(kstStamp(new Date(snap.fetchedAt)))}</time></span><span>${esc(snap.contentType ?? '')}</span><a href="../raw/${esc(def.id)}/${esc(sample.id)}.${ext(sample)}">${snap.skeleton ? '구조 파일(값 지움)' : '원문 파일'}</a>${errLink}</p>
<p class="evidence">요청: <code>${esc(snap.request.method)} ${esc(snap.request.url)}</code>${snap.request.body ? ` · 본문 <code>${esc(snap.request.body)}</code>` : ''}</p>
${codebox(highlight(pretty(snap.body, sample.format), sample.format))}
${masked}</div>`;
}

function sampleGroup(def, samples, snaps, prefix, errorCodes) {
  if (!samples.length) return '<p class="muted">아직 없다.</p>';
  const formats = [...new Set(samples.map((s) => s.format))].sort();
  const seg = formats.length > 1
    ? `<div class="seg" role="group" aria-label="응답 형식">${formats.map((f) => `<button class="btn" type="button" data-format-btn="${f}">${f.toUpperCase()}</button>`).join('')}</div>` : '';
  const tabs = `<div class="tabs" role="group" aria-label="응답 고르기">${samples.map((s) => `<button class="btn" type="button" data-tab="${prefix}-${s.id}" data-format="${s.format}">${esc(s.label)}</button>`).join('')}</div>`;
  return `<div data-tabs>${seg}${tabs}${samples.map((s) => samplePanel(def, s, snaps.get(s.id), prefix, errorCodes)).join('\n')}</div>`;
}

/** 응답에 실제로 나온 필드 이름 가운데 필드 풀이 표에 없는 것. */
export function undocumentedFields(def, snaps) {
  const known = new Set();
  for (const f of def.fields) {
    for (const part of f.name.split(/[/,]/)) known.add(part.trim().split('.').pop().split(' ')[0]);
  }
  const seen = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { seen.add(k); walk(x); }
  };
  for (const s of def.samples) {
    if (s.kind !== 'success' || s.format !== 'json') continue;
    const snap = snaps.get(s.id);
    if (!snap) continue;
    try { walk(JSON.parse(snap.body)); } catch { /* 건너뜀 */ }
  }
  const structural = new Set(['response', 'header', 'body', 'items', 'item']);
  return [...seen].filter((k) => !known.has(k) && !structural.has(k)).sort();
}

const shortPath = (p) => p.replace(/^\$\.?/, '') || '(맨 위)';

/** "상태" 구역의 응답 구조 기록. JSON과 XML을 따로 보인다. */
function shapeBlock(ledger) {
  if (ledger?.since && ledger?.xml?.since) return `${shapeOne(ledger, 'JSON')}\n${shapeOne(ledger.xml, 'XML')}`;
  return ledger?.xml?.since ? shapeOne(ledger.xml, 'XML') : shapeOne(ledger, 'JSON');
}

function shapeOne(ledger, format) {
  if (!ledger?.since) return '<p class="muted">응답 구조 기록이 아직 없다. 다음 수집 때부터 쌓인다.</p>';
  const events = ledger.events.map((e) => {
    const parts = [];
    if (e.added.length) parts.push(`처음 본 필드 ${e.added.map((p) => `<code>${esc(shortPath(p))}</code>`).join(' ')}`);
    if (e.typeChanges.length) parts.push(`처음 본 타입 ${e.typeChanges.map((c) => `<code>${esc(shortPath(c.path))}</code> → ${esc(c.type)}`).join(', ')}`);
    return `<li><time datetime="${esc(e.date)}">${esc(e.date)}</time> · ${parts.join(' · ')}</li>`;
  }).join('\n');
  const stale = stalePaths(ledger);
  return `<p>${format} 응답에 나온 필드 경로 ${Object.keys(ledger.paths).length}개를 ${esc(ledger.since)}부터 기록하고 있다. 값은 보지 않고 ${format === 'XML' ? '경로만 본다(XML에는 타입이 없다)' : '경로와 타입만 본다'}.</p>
${events ? `<ul class="changes">${events}</ul>` : `<p class="muted">${esc(ledger.since)} 뒤로 처음 보는 필드나 타입은 없었다.</p>`}
${stale.length ? `<p class="evidence">${STALE_DAYS}일 넘게 응답에 나오지 않은 필드: ${stale.map((s) => `<code>${esc(shortPath(s.path))}</code>(마지막 ${esc(s.lastSeen)})`).join(' ')}</p>` : ''}
<p class="evidence">받은 자료에 따라 있다가 없는 필드도 있다. 이 기록은 "원본이 바뀌었다"가 아니라 "이 사이트가 받은 응답에서 그날 처음 봤다"는 뜻이다.</p>`;
}

/** "복사할 코드" 구역. 주소를 싣지 않는 자동 페이지(hideRequest)에서는 만들지 않는다. */
function codeSection(code) {
  return `<section class="card" id="code"><h2>복사할 코드</h2>
<p class="muted">"요청"에서 값을 바꾸면 여기도 바뀐다. 키는 코드에 적지 말고 환경 변수로 넣는다.</p>
<div data-tabs>
<div class="tabs" role="group" aria-label="언어">${LANGS.map(([k, l]) => `<button class="btn" type="button" data-tab="code-${k}">${l}</button>`).join('')}</div>
${LANGS.map(([k, l]) => `<div class="panel" data-panel="code-${k}"><h3 class="panel-title">${l}</h3>${codebox(esc(code[k]), { id: `code-${k}` })}</div>`).join('\n')}
</div>
</section>`;
}

export function apiPage(rawDef, config, dataDir = DATA_DIR) {
  const allSnaps = new Map(rawDef.samples.map((s) => [s.id, loadSnapshot(rawDef.id, s.id, dataDir)]));
  // 선택 샘플(자동 페이지의 1건·XML)은 받은 것만 보인다. 그 API가 주지 않는 모양일 수 있다.
  const def = { ...rawDef, samples: rawDef.samples.filter((s) => !s.optional || allSnaps.get(s.id)) };
  const snaps = allSnaps;
  const errorCodes = new Set(loadContent().errorCodes.rows.map((r) => r[0]));
  const ledger = loadLedger(def.id, dataDir);
  const main = snaps.get(def.demo.sample);
  const at = main ? new Date(main.fetchedAt) : new Date();
  const req = buildRequest(def, {}, { now: at });
  const spec = {
    method: def.request.method, url: def.request.url, keyParam: def.request.keyParam,
    bodyTemplate: def.request.bodyTemplate ?? null,
    query: def.request.params.filter((p) => (p.in ?? 'query') === 'query' && req.values[p.name] !== undefined).map((p) => [p.name, req.values[p.name]]),
    body: req.body,
  };
  const code = allCode(spec);
  const success = def.samples.filter((s) => s.kind === 'success');
  const failures = def.samples.filter((s) => s.kind !== 'success');
  const got = def.samples.filter((s) => snaps.get(s.id));
  const latest = got.map((s) => snaps.get(s.id).fetchedAt).sort().pop();
  const missing = success.filter((s) => !snaps.get(s.id));
  const extra = undocumentedFields(def, snaps);
  // 자동 페이지: 함정은 받은 응답에서 찾고, 필드 풀이에는 실제로 본 타입을 적는다.
  const pitfalls = def.auto ? [...def.pitfalls, ...autoPitfalls(def, snaps)] : def.pitfalls;
  const seenTypes = def.auto ? observedTypes(snaps) : null;
  const seenNote = (name) => {
    if (!seenTypes) return '';
    const key = String(name).split('.').pop();
    const t = seenTypes.get(key);
    return t ? `${[...t].map((x) => TYPE_KO[x] ?? x).join(' · ')}로 왔다` : '받은 응답에 없었다';
  };
  const demoHtml = main ? renderDemo(def.demo.type, main.body) : null;
  const watch = healthBlock(def, watchRow(def, config));

  const paramRows = def.request.params.map((p) => {
    const v = req.values[p.name] ?? '';
    const where = p.in ?? 'query';
    return `<tr><td><code>${esc(p.name)}</code>${where === 'body' ? ' <span class="chip">본문</span>' : ''}</td><td>${p.required ? '<span class="req">필수</span>' : '선택'}</td><td><input type="text" value="${esc(v)}" data-param="${esc(p.name)}" data-in="${esc(where)}" data-default="${esc(v)}" aria-label="${esc(p.name)} 값" autocomplete="off" spellcheck="false"></td><td>${esc(p.desc)}</td></tr>`;
  }).join('\n');

  const body = `
<p><a href="../index.html">← API 목록</a></p>
<h1>${esc(def.name)}</h1>
<p class="lead">${esc(def.summary)}</p>
${def.auto ? autoNotice(def) : ''}

${missing.length ? `<p class="notice">성공 응답 ${missing.length}개를 아직 받지 못했다(${missing.map((s) => esc(`${s.format.toUpperCase()} ${s.label}`)).join(', ')}). 원본 서버가 응답하면 다음 수집 때 채워진다.</p>` : ''}
<div class="layout">
<nav class="toc" aria-label="이 페이지 목차"><ol>${SECTIONS.map(([id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('')}</ol></nav>
<div>
<section class="card" id="overview"><h2>한눈에</h2>
<dl class="facts">
<dt>포털 이름</dt><dd>${esc(def.portalName)}</dd>
${def.auto ? `<dt>활용 순위</dt><dd>공공데이터포털 오픈API(REST) 활용신청 순 ${esc(def.rank)}위${def.applyCount ? ` · 활용신청 ${esc(def.applyCount.toLocaleString('ko-KR'))}건` : ''}</dd>` : ''}
<dt>제공 기관</dt><dd>${esc(def.provider)}</dd>
<dt>승인 방식</dt><dd>${esc(def.approval)}</dd>
<dt>하루 한도</dt><dd>${esc(def.dailyLimit)}</dd>
<dt>갱신 주기</dt><dd>${esc(def.updateCycle)}</dd>
<dt>이용허락범위</dt><dd>${esc(def.license)}</dd>
<dt>응답 계열</dt><dd>${def.style === 'odcloud' ? 'odcloud형 (api.odcloud.kr)' : '전통형 (apis.data.go.kr)'} · <a href="../pitfalls.html#two-styles">차이 보기</a></dd>
<dt>신청</dt><dd><a href="${esc(def.portalUrl)}" rel="noopener">공공데이터포털에서 활용신청</a></dd>
<dt>여기 실은 응답</dt><dd>${got.length}개${latest ? ` · 가장 최근에 받은 날짜 ${esc(kstStamp(new Date(latest)))}` : ''}</dd>
</dl>
<p class="evidence" style="margin-top:10px">승인 방식·한도·이용허락범위는 ${esc(def.portalCheckedAt)}에 포털 상세 페이지에서 읽은 값이다. 바뀔 수 있으니 신청 전에 포털에서 다시 확인한다.</p>
</section>

<section class="card" id="request"><h2>요청</h2>
${def.hideRequest ? `<p class="notice">이 API는 요청 주소(또는 필요한 변수 값)가 아주 긴 글자라, 이 사이트의 키 유출 검사에 키처럼 보인다. 검사를 느슨하게 하지 않으려고 주소·예시 값·복사할 코드를 싣지 않았고, 불러 보지도 않았다. 주소는 <a href="${esc(def.portalUrl)}" rel="noopener">포털 문서</a>에서 본다.</p>` : `<p><span class="chip accent">${esc(def.request.method)}</span> <code>${esc(def.request.url)}</code></p>`}
<p class="muted">값을 바꾸면 아래 주소와 "복사할 코드"가 같이 바뀐다. 이 화면은 원본 API를 부르지 않는다. 키 자리는 항상 <code>***</code>다.</p>
<div class="table-wrap"><table class="data"><thead><tr><th>변수</th><th>필수</th><th>값</th><th>설명</th></tr></thead><tbody>
<tr><td><code>${esc(def.request.keyParam)}</code></td><td><span class="req">필수</span></td><td><code>***</code></td><td>공공데이터포털에서 받은 인증키</td></tr>
${paramRows}
</tbody></table></div>
<p style="margin-top:12px"><button class="btn" type="button" data-reset>처음 값으로</button></p>
${def.hideRequest ? '' : `<h3>만들어진 주소</h3>
${codebox(esc(maskedUrl(spec)), { wrap: true, id: 'req-url' })}`}
${spec.body != null ? `<h3>요청 본문 (JSON)</h3>${codebox(esc(spec.body), { wrap: true, id: 'req-body' })}` : ''}
</section>

<section class="card" id="response"><h2>실제 응답</h2>
<p class="muted">${def.skeleton ? '직접 받은 응답에서 값을 모두 지운 것이다(이용 조건). 필드 이름, 타입, 결과 코드만 받은 그대로다.' : '직접 받은 응답이다. 한 줄로 온 것은 읽기 좋게 줄바꿈과 들여쓰기만 넣었다. 받은 그대로는 "원문 파일"에 있다.'}</p>
${success.length ? sampleGroup(def, success, snaps, 'ok') : `<p class="notice">이 API로는 데이터를 받지 못해 성공 응답이 없다. 실제로 온 응답은 아래 "실패 응답"에 있다.</p>`}
</section>

<section class="card" id="fields"><h2>필드 풀이</h2>
<div class="table-wrap"><table class="data"><thead><tr><th>필드</th><th>뜻</th><th>실제로 받아 보니</th></tr></thead><tbody>
${def.fields.map((f) => `<tr><td><code>${esc(f.name)}</code></td><td>${esc(f.meaning)}</td><td>${esc(f.note ?? seenNote(f.name))}</td></tr>`).join('\n') || '<tr><td colspan="3">포털 문서에 응답 필드 설명이 없다.</td></tr>'}
</tbody></table></div>
${extra.length ? `<p class="evidence" style="margin-top:10px">응답에는 있지만 위 표에 풀이를 적지 않은 필드: ${extra.map((k) => `<code>${esc(k)}</code>`).join(' ')}</p>` : ''}
</section>

<section class="card" id="failures"><h2>실패 응답</h2>
<p class="muted">키가 틀렸을 때, 변수가 틀렸을 때, 결과가 없을 때 실제로 온 응답이다. 하루 한도를 넘겼을 때의 응답은 아직 받아 보지 못했다.</p>
${sampleGroup(def, failures, snaps, 'fail', errorCodes)}
</section>

<section class="card" id="pitfalls"><h2>함정</h2>
${def.auto ? '<p class="muted">받은 응답에서 기계적으로 찾은 것이다. 근거는 각 항목 아래에 있다.</p>' : ''}
<ul class="pitfalls">
${pitfalls.length ? '' : '<li><p>받은 응답에서 찾은 함정은 없다. 다른 API에서 자주 걸리는 것은 공통 함정에 있다.</p></li>'}
${pitfalls.map((p) => `<li><h3>${esc(p.title)}</h3><p>${esc(p.body)}</p><p class="evidence"><span class="chip ${p.source === '실제 호출' ? 'ok' : ''}">${esc(p.source)}</span> ${esc(p.evidence)}</p></li>`).join('\n')}
</ul>
<p style="margin-top:12px"><a href="../pitfalls.html">여러 API에 공통인 함정 보기</a></p>
</section>

${def.hideRequest ? '<section class="card" id="code"><h2>복사할 코드</h2><p class="muted">요청 주소를 싣지 않은 API라 코드도 싣지 않았다(위 "요청" 참고).</p></section>' : ''}
${def.hideRequest ? '' : codeSection(code)}

<section class="card" id="demo"><h2>활용 예: ${esc(def.demo.caption)}</h2>
${demoHtml ? `<p class="muted">위 "실제 응답"의 "${esc(def.samples.find((s) => s.id === def.demo.sample).label)}" 응답으로 그렸다.</p>${demoHtml}` : main ? '<p class="muted">받은 응답에 표로 펼 목록이 없어 그리지 않았다. 위 "실제 응답"을 본다.</p>' : '<p class="notice">이 화면을 그릴 성공 응답을 아직 받지 못했다.</p>'}
</section>

<section class="card" id="status"><h2>상태</h2>
<h3>지금 살아 있는가</h3>
${watch}
<h3>여기 실은 응답</h3>
<p class="muted">이 페이지의 응답은 ${def.auto ? '일주일에 한 번' : '하루 한 번'} 다시 받는다. 받지 못한 날은 이전 응답을 그대로 두고 받은 날짜로 구분한다.</p>
<h3>응답 구조 기록</h3>
${shapeBlock(ledger)}
</section>
</div></div>
${def.hideRequest ? '' : `<script type="application/json" id="api-spec">${JSON.stringify(spec).replace(/</g, '\\u003c')}</script>`}`;
  return page({
    title: `${def.name} 응답 예시와 함정 | ${config.title}`,
    description: `${def.portalName}: 요청 주소, 실제 JSON·XML 응답, 실패 응답, 함정, 복사할 코드`,
    rel: '../', current: 'api', body, config, path: `apis/${def.id}.html`,
  });
}

/** 자동 페이지 맨 위의 안내. 종류(data, shape, doc)마다 다르다. */
function autoNotice(def) {
  const head = `이 페이지는 공공데이터포털 문서와 이 사이트의 키로 실제로 부른 결과로 <strong>자동으로 만들었다</strong>. 변수 설명과 필드 뜻은 포털 문서의 것이다. 이 API의 기능 ${esc(def.opsCount)}개 중 "${esc(def.opName)}" 하나를 다룬다.`;
  if (def.kind === 'shape') {
    return `<p class="notice">${head} <strong>이용허락범위가 "${esc(String(def.license).split(/\s+해당/)[0].slice(0, 60))}"이라 응답의 값은 싣지 않았다.</strong> 실제로 받은 응답에서 값을 모두 지우고(글자는 "…", 숫자는 0) 필드 이름과 타입, 결과 코드만 남겼다.</p>`;
  }
  if (def.hideRequest) {
    return `<p class="notice">${head} <strong>요청 주소나 필요한 변수 값이 아주 긴 글자(또는 휴대전화 번호 꼴)라, 이 사이트의 키·개인정보 검사에 걸린다.</strong> 검사를 느슨하게 하지 않으려고 주소·예시 값·복사할 코드·응답을 싣지 않았다. 변수와 응답 필드는 포털 문서에서 옮겼다. 주소는 <a href="${esc(def.portalUrl)}" rel="noopener">포털 문서</a>에서 본다.</p>`;
  }
  if (def.kind === 'doc') {
    const tries = (def.tries ?? []).map((x) => x.code ? `${x.kind} ${x.code}` : x.status ? `${x.kind} HTTP ${x.status}` : x.kind).slice(0, 8);
    return `<p class="notice">${head} <strong>이 API로는 데이터를 받지 못했다.</strong> ${esc(def.note ?? REASONS[def.reason] ?? def.reason ?? '')}.${tries.length ? ` 문서 예시 값, 최근 날짜, 필수 변수만, 다른 기능 등으로 ${esc(def.tries.length)}번 불러 본 결과: ${esc(tries.join(', '))}${def.tries.length > 8 ? ' …' : ''}.` : ''} 아래 "실패 응답"에 문서 예시 값대로 불렀을 때 실제로 온 응답을 실었다.</p>`;
  }
  return `<p class="notice">${head} 함정은 받은 응답에서 기계적으로 찾은 것만 적었다. 손으로 확인한 페이지는 <a href="../index.html">목록</a> 맨 위에 있다.</p>`;
}

/** 카탈로그 상태 → 짧은 이름. */
export const CATALOG_LABEL = {
  ok: '실림', 'fetch-failed': '응답 받기 실패', 'key-like-url': '키처럼 긴 값', license: '이용 조건', 'no-spec': '문서 못 읽음', odcloud: '문서 못 읽음', key: '키 승인 대기', denied: '접근 거부',
  service: '문서 주소 오류', backend: '원본 오류', params: '값 맞추기 필요', format: '형식 다름', 'too-big': '응답이 너무 큼', 'no-key': '아직 안 불러 봄',
};

/** 필드 풀이 표의 필드 이름들(경로의 마지막 마디). 목록에서 필드 이름으로 찾는 데 쓴다. */
const fieldNames = (fields = []) => [...new Set(fields.flatMap((f) => String(f.name).split(/[/,\s]+/)).map((n) => n.split('.').pop()).filter((n) => /^[A-Za-z_]\w{2,}$/.test(n)))];

/** 목록 페이지의 "활용 순위 500위" 표. */
function catalogTable(catalog, autoDefsById) {
  const autoIds = new Set(autoDefsById.keys());
  if (!catalog?.length) return '';
  const count = (pred) => catalog.filter(pred).length;
  const curated = count((e) => e.curated);
  const auto = count((e) => autoIds.has(String(e.portalId)));
  const kindCount = (k) => [...autoDefsById.values()].filter((d) => d.kind === k).length;
  const rows = catalog.map((e) => {
    const href = e.curated ? `apis/${e.curated}.html` : autoIds.has(String(e.portalId)) ? `apis/${e.portalId}.html` : null;
    const def = autoDefsById.get(String(e.portalId));
    const status = def?.kind === 'doc' ? def.reason : e.status;
    const label = e.curated ? '자세히 정리' : def?.kind === 'data' ? '실제 응답' : def?.kind === 'shape' ? '구조만' : (CATALOG_LABEL[status] ?? status);
    const tone = e.curated ? 'accent' : def?.kind === 'data' ? 'ok' : def?.kind === 'shape' ? '' : 'warn';
    const reason = e.curated || def?.kind === 'data' ? '' : def?.kind === 'shape' ? `이용허락범위가 "${String(e.license ?? '').split(/\s+해당/)[0].slice(0, 40)}"라 값을 지우고 구조만 실었다` : (def?.note ?? REASONS[status] ?? '');
    const name = String(e.title ?? '').replace(/^[^_]+_/, '');
    const text = [e.title, e.provider, e.classification, e.keywords, e.portalId, ...fieldNames(def?.fields)].join(' ').toLowerCase();
    return `<tr data-row data-text="${esc(text)}"><td class="num">${esc(e.rank)}</td><td>${href ? `<a href="${esc(href)}">${esc(name)}</a>` : esc(name)}<br><small>${esc(e.provider ?? '')}</small></td><td><small>${esc(String(e.classification ?? '').split(' - ')[0])}</small></td><td><span class="chip ${tone}"${reason ? ` title="${esc(reason)}"` : ''}>${esc(label)}</span>${reason ? `<br><small>${esc(reason)}</small>` : ''}</td><td class="num">${e.applyCount ? esc(e.applyCount.toLocaleString('ko-KR')) : '—'}</td><td><a href="https://www.data.go.kr/data/${esc(e.portalId)}/openapi.do" rel="noopener">포털</a></td></tr>`;
  }).join('\n');
  return `<section class="card catalog" id="top500" style="margin-top:28px"><h2>공공데이터포털 활용 순위 ${catalog.length}위까지</h2>
<p>포털의 오픈API(REST) 가운데 활용신청이 많은 순서다. <strong>${curated + auto}개 모두</strong> 페이지가 있다: 손으로 자세히 정리한 ${curated}개, 실제 데이터를 받은 ${kindCount('data')}개, 이용 조건 때문에 구조만 실은 ${kindCount('shape')}개, 데이터를 받지 못해 포털 문서와 실제로 온 실패 응답을 실은 ${kindCount('doc')}개. 데이터를 받지 못한 것은 이유를 적었다.</p>
<p class="evidence">각 API를 이 사이트의 키로 불러 본 결과다. 마지막으로 불러 본 날: ${esc([...new Set(catalog.map((e) => e.checkedAt).filter(Boolean))].sort().at(-1) ?? '—')}. "이용 조건"은 공공누리 제2~4유형(상업적 이용 금지·변경 금지)이라 응답 원문을 싣지 않은 것이다.</p>
<div class="table-wrap"><table class="data"><thead><tr><th class="num">순위</th><th>API</th><th>분류</th><th>이 사이트</th><th class="num">활용신청</th><th>문서</th></tr></thead><tbody>
${rows}
</tbody></table></div>
<p class="empty-msg" data-row-empty hidden>맞는 API가 없다.</p>
</section>`;
}

export function indexPage(allDefs, config, dataDir = DATA_DIR) {
  const defs = allDefs.filter((d) => !d.auto);
  const autoDefsById = new Map(allDefs.filter((d) => d.auto).map((d) => [d.id, d]));
  const cats = [...new Set(defs.map((d) => d.category))];
  const content = loadContent();
  const examples = errorExamples(allDefs, content, dataDir);
  const errorLinks = content.errorCodes.rows.filter((r) => examples.has(r[0]))
    .map((r) => `<a href="errors/${esc(r[0])}.html"><code>${esc(r[0])}</code> ${esc(examples.get(r[0])[0].name || r[1])}</a>`).join(' · ');
  const cards = defs.map((d) => {
    const count = d.samples.filter((s) => loadSnapshot(d.id, s.id, dataDir)).length;
    const text = [d.name, d.portalName, d.provider, d.category, d.summary, d.id, ...fieldNames(d.fields)].join(' ').toLowerCase();
    const row = watchRow(d, config);
    return `<li data-card data-category="${esc(d.category)}" data-text="${esc(text)}"><article class="api-card">
<h2><a href="apis/${esc(d.id)}.html">${esc(d.name)}</a></h2>
<p>${esc(d.summary)}</p>
<p class="meta"><span class="chip accent">${esc(d.category)}</span><span>${esc(d.provider)}</span><span>${esc(d.approval.split(' ')[0])}</span><span>실제 응답 ${count}개</span>${row ? healthChip(row) : ''}</p>
</article></li>`;
  }).join('\n');
  const body = `
<h1>${esc(config.title)}</h1>
<p class="lead">${esc(config.tagline)}. 활용신청을 하고 키가 반영되기를 기다리기 전에, 응답이 어떻게 생겼는지와 어디서 걸려 넘어지는지를 먼저 확인할 수 있다.</p>
${config.watch ? `<p class="status-cta"><a class="btn primary" href="status/index.html">API ${config.watch.total}개의 상태 보기</a><a class="btn" href="status/feed.xml">변경 알림 구독 (RSS)</a><span class="muted">한국 공개 API ${config.watch.total}개가 살아 있는지, 응답 구조와 문서가 바뀌었는지 6시간마다 확인해 기록한다.</span></p>` : ''}
<div class="filters" role="search">
<input type="search" data-search placeholder="이름, 기관, 필드 이름으로 찾기 (예: 공휴일, 기상청, locdate)" aria-label="API 찾기">
<div class="chips" role="group" aria-label="분류"><button class="btn" type="button" data-cat="" aria-pressed="true">전체</button>${cats.map((c) => `<button class="btn" type="button" data-cat="${esc(c)}" aria-pressed="false">${esc(c)}</button>`).join('')}</div>
</div>
<ul class="grid">
${cards}
</ul>
<p class="empty-msg" data-empty hidden>맞는 API가 없다.</p>
${catalogTable(config.catalog, autoDefsById)}
<section class="card" style="margin-top:28px"><h2>먼저 읽으면 좋은 것</h2>
<p><a href="pitfalls.html">공통 함정</a>: 1건이면 객체로 오는 목록, HTTP 200으로 오는 오류, 두 번 인코딩한 키처럼 여러 API에서 똑같이 걸리는 것을 실제 응답과 함께 모았다.</p>
${errorLinks ? `<p>오류 코드별 실제 응답: ${errorLinks} · <a href="errors/odcloud.html">odcloud형(국세청 등) 오류 모음</a></p>` : ''}
</section>`;
  return page({ title: config.title, description: config.tagline, rel: '', current: 'index', body, config, path: 'index.html' });
}

export function pitfallsPage(defs, config, dataDir = DATA_DIR) {
  const content = loadContent();
  const examples = errorExamples(defs, content, dataDir);
  const byId = new Map(defs.map((d) => [d.id, d]));
  const items = content.items.map((it) => {
    const figs = (it.examples ?? []).map((ex) => {
      const snap = loadSnapshot(ex.api, ex.sample, dataDir);
      const def = byId.get(ex.api);
      const sample = def?.samples.find((s) => s.id === ex.sample);
      if (!snap || !sample) return '';
      let text = pretty(snap.body, sample.format);
      if (ex.tail && snap.body.length > ex.tail) text = `… ${snap.body.trim().slice(-ex.tail)}`;
      else if (ex.maxChars && text.length > ex.maxChars) text = `${text.slice(0, ex.maxChars)}\n… (줄임)`;
      return `<figure><figcaption>${esc(ex.caption)} · <a href="apis/${esc(ex.api)}.html">${esc(def.name)}</a> · 받은 날짜 ${esc(kstStamp(new Date(snap.fetchedAt)))}</figcaption>${codebox(highlight(text, sample.format))}</figure>`;
    }).filter(Boolean).join('');
    return `<section class="card" id="${esc(it.id)}"><h2>${esc(it.title)}</h2><p>${esc(it.body)}</p>${figs ? `<div class="cmp">${figs}</div>` : ''}<p class="evidence">근거: ${esc(it.evidence)}</p></section>`;
  }).join('\n');
  const codes = content.errorCodes;
  const body = `
<h1>공통 함정</h1>
<p class="lead">${esc(content.intro)}</p>
<nav class="card" aria-label="이 페이지 목차"><ol style="margin:0;padding-left:1.3em">${content.items.map((it) => `<li><a href="#${esc(it.id)}">${esc(it.title)}</a></li>`).join('')}<li><a href="#error-codes">오류 코드 표</a></li></ol></nav>
${items}
<section class="card" id="error-codes"><h2>오류 코드 표</h2>
<p class="muted">${esc(codes.note)}</p>
<div class="table-wrap"><table class="data"><thead><tr><th>코드</th><th>이름</th><th>뜻</th><th>실제로 받아 봤나</th></tr></thead><tbody>
${codes.rows.map((r) => `<tr><td>${examples.has(r[0]) ? `<a href="errors/${esc(r[0])}.html"><code>${esc(r[0])}</code></a>` : `<code>${esc(r[0])}</code>`}</td><td><code>${esc(r[1])}</code></td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join('\n')}
</tbody></table></div>
${odcloudExamples(defs, dataDir).size ? '<p style="margin-top:12px">주소가 api.odcloud.kr인 API(국세청, 청약홈 등)의 오류는 번호가 다르다: <a href="errors/odcloud.html">odcloud형 오류 모음</a></p>' : ''}
</section>`;
  return page({
    title: `공통 함정 | ${config.title}`,
    description: '공공데이터포털 API를 쓸 때 여러 API에서 똑같이 걸리는 함정을 실제 응답과 함께 정리',
    rel: '', current: 'pitfalls', body, config, path: 'pitfalls.html',
  });
}

export function aboutPage(allDefs, config) {
  const defs = allDefs.filter((d) => !d.auto);
  const autoCount = allDefs.length - defs.length;
  const body = `
<h1>이 사이트는</h1>
<section class="card"><h2>무엇을 하는가</h2>
<p>공공데이터포털(data.go.kr) API는 문서만으로는 응답이 어떻게 오는지 알기 어렵다. 확인하려면 API마다 활용신청을 하고 키가 반영되기를 기다려야 한다. 이 사이트는 미리 신청해 받아 둔 실제 응답을 받은 날짜와 함께 보여 준다.</p>
<ul>
<li>하루 한 번 API마다 몇 번만 부르고 그 응답을 저장해 보여 준다. 방문자가 페이지를 열어도 원본 API를 부르지 않는다.</li>
<li>인증키는 화면, 저장한 응답, 코드 어디에도 싣지 않는다. 키 자리는 항상 <code>***</code>다.</li>
<li><a href="status/index.html">API 상태판</a>은 한국 공개 API${config.watch ? ` ${config.watch.total}개` : ''}를 하루 한 번에서 네 번 확인하고, 응답이 없거나 구조·문서가 바뀌면 기록한다. 새 변경은 <a href="status/feed.xml">피드</a>로 받아 볼 수 있다.</li>
<li>함정은 실제로 받은 응답이나 문서에서 본 것만 적고, 어디서 봤는지를 함께 적는다.</li>
</ul></section>
<section class="card"><h2>출처와 이용 조건</h2>
<p>여기 실은 응답은 각 제공 기관이 공공데이터포털을 통해 제공하는 공공데이터다.</p>
<div class="table-wrap"><table class="data"><thead><tr><th>API</th><th>제공 기관</th><th>이용허락범위</th><th>출처</th></tr></thead><tbody>
${defs.map((d) => `<tr><td><a href="apis/${esc(d.id)}.html">${esc(d.name)}</a></td><td>${esc(d.provider)}</td><td>${esc(d.license)}</td><td><a href="${esc(d.portalUrl)}" rel="noopener">${esc(d.portalName)}</a></td></tr>`).join('\n')}
</tbody></table></div>
${autoCount ? `<p style="margin-top:12px">이 밖에 포털 문서와 실제 응답으로 자동으로 만든 페이지 ${autoCount}개가 있다. 이용허락범위가 "제한 없음" 또는 공공누리 제1유형인 것만 실었고, 각 페이지 "한눈에"에 제공 기관과 이용허락범위, 포털 주소를 적었다. 전화·팩스·메일과 사람 이름일 수 있는 필드(대표자, 담당자 등)는 필드 이름과 설명으로 찾아 "(가림)"으로 바꿨다.</p>` : ''}
<p style="margin-top:12px">공공기관이나 공공데이터포털이 이 사이트를 운영·후원·보증하지 않는다. 응답은 받은 시점의 것이며 정확성이나 최신 여부를 보증하지 않는다. 실제 판단(공휴일, 날씨, 사업자 상태, 입찰)에는 원본을 직접 조회한다.</p>
</section>
<section class="card"><h2>개인정보</h2>
<p>유기동물 공고 응답에 들어 있는 보호소 전화번호와 대표자 이름은 "(가림)"으로 바꿔 실었다. 개인사업자의 사업자등록번호가 든 응답은 번호와 상호, 주소를 함께 가린다. 음식점·숙박 같은 인허가 업소의 상호와 주소, 입찰·계약 담당자 이름도 가린다. 휴대전화 번호 꼴의 값은 어느 필드에 있든 가린다. 사업자 상태 조회 예시에는 널리 공개된 대기업 법인의 번호만 쓴다. 아파트 실거래가 응답에는 동·호수와 사람 이름이 들어 있지 않다(매도자·매수자는 개인/법인 구분만 온다). 실린 내용에 문제가 있으면 알려 주면 내린다.</p>
</section>`;
  return page({ title: `이 사이트는 | ${config.title}`, description: '사이트 소개, 출처, 이용 조건, 개인정보 처리', rel: '', current: 'about', body, config, path: 'about.html' });
}

/** 오류 코드 하나의 페이지. 그 코드를 실제로 받은 응답이 있을 때만 만든다. */
export function errorPage(row, examples, content, config) {
  const [code, names, meaning] = row;
  const seenNames = [...new Set(examples.map((x) => x.name).filter(Boolean))];
  const detail = content.errorCodes.details?.[code];
  const statuses = [...new Set(examples.map((x) => x.snap.status))].sort();
  const figs = examples.map(({ def, sample, snap }) => `<section class="card"><h2><a href="../apis/${esc(def.id)}.html#failures">${esc(def.name)}</a> · ${esc(sample.label)}</h2>
<p class="sample-meta"><span class="chip ${snap.status >= 200 && snap.status < 300 ? 'warn' : 'err'}">HTTP ${esc(snap.status)}</span><span>${esc(sample.format.toUpperCase())}</span><span>받은 날짜 <time datetime="${esc(snap.fetchedAt)}">${esc(kstStamp(new Date(snap.fetchedAt)))}</time></span><a href="../raw/${esc(def.id)}/${esc(sample.id)}.${ext(sample)}">원문 파일</a></p>
<p class="evidence">요청: <code>${esc(snap.request.method)} ${esc(snap.request.url)}</code></p>
${codebox(highlight(pretty(snap.body, sample.format), sample.format))}</section>`).join('\n');
  const title = seenNames[0] ?? names;
  const body = `
<p><a href="../pitfalls.html#error-codes">← 오류 코드 표</a></p>
<h1><code>${esc(title)}</code> (오류 코드 ${esc(code)})</h1>
<p class="lead">${esc(meaning)}.</p>
<section class="card"><h2>한눈에</h2>
<dl class="facts">
<dt>코드</dt><dd><code>${esc(code)}</code></dd>
<dt>포털 안내의 이름</dt><dd><code>${esc(names)}</code></dd>
<dt>실제 응답에 적혀 온 이름</dt><dd>${seenNames.map((n) => `<code>${esc(n)}</code>`).join(' ') || '—'}</dd>
<dt>실제로 온 HTTP 상태</dt><dd>${statuses.map((s) => esc(s)).join(', ')}</dd>
<dt>이 사이트가 받은 응답</dt><dd>${examples.length}개 (${[...new Set(examples.map((x) => x.def.name))].map(esc).join(', ')})</dd>
</dl>
${detail ? `<h3>언제 오는가</h3><p>${esc(detail.body)}</p><p class="evidence">근거: ${esc(detail.evidence)}</p>` : ''}
</section>
${figs}
<p><a href="../pitfalls.html">여러 API에 공통인 함정 보기</a></p>`;
  return page({
    title: `${title} (오류 코드 ${code}) 실제 응답 | ${config.title}`,
    description: `공공데이터포털 오류 코드 ${code} ${title}: ${meaning}. 실제로 받은 응답 ${examples.length}개와 HTTP 상태`,
    rel: '../', current: 'pitfalls', body, config, path: `errors/${code}.html`,
  });
}

/** odcloud형(api.odcloud.kr) 오류의 뜻. 실제로 받은 것만 적는다. */
const ODCLOUD_ERRORS = {
  '-401': ['키를 보내지 않았다', '질의에 serviceKey를 넣거나 Authorization: Infuser 헤더로 보낸다.'],
  '-4': ['키가 틀렸거나 등록되지 않았다', '활용신청이 승인됐는지, 키를 두 번 인코딩하지 않았는지 본다.'],
  '-5': ['원본 서버 오류', '내 요청이 틀린 것이 아니다. 잠시 뒤 다시 부른다.'],
  BAD_JSON_REQUEST: ['본문이 JSON이 아니다', '따옴표와 괄호, Content-Type: application/json을 본다.'],
  REQUEST_DATA_MALFORMED: ['본문에 필요한 값이 없다', '국세청 상태조회라면 본문에 b_no 배열이 있어야 한다.'],
  TOO_LARGE_REQUEST: ['한 번에 너무 많이 물었다', '국세청 상태조회는 한 번에 100개까지다. 나눠서 부른다.'],
};

/** odcloud형 실패 응답에서 오류 값을 꺼낸다. {"code": -401} 또는 {"status_code": "BAD_JSON_REQUEST"}. 아니면 null. */
export function odcloudErrorOf(snap) {
  let j;
  try { j = JSON.parse(snap?.body ?? ''); } catch { return null; }
  if (j && typeof j.code === 'number' && j.code < 0 && 'msg' in j) return { code: String(j.code), msg: j.msg };
  if (j && typeof j.status_code === 'string' && j.status_code !== 'OK') return { code: j.status_code, msg: '' };
  return null;
}

/** odcloud형 오류를 실제로 받은 응답들. 오류마다 3개까지. */
export function odcloudExamples(defs, dataDir = DATA_DIR) {
  const out = new Map();
  for (const def of [...defs.filter((d) => !d.auto), ...defs.filter((d) => d.auto)]) {
    for (const sample of def.samples.filter((s) => s.kind === 'error')) {
      const snap = loadSnapshot(def.id, sample.id, dataDir);
      const e = odcloudErrorOf(snap);
      if (!e || !ODCLOUD_ERRORS[e.code]) continue;
      const list = out.get(e.code) ?? [];
      if (list.length < 3) list.push({ def, sample, snap, msg: e.msg });
      out.set(e.code, list);
    }
  }
  return out;
}

/** odcloud형 오류를 한곳에 모은 페이지. */
export function odcloudErrorsPage(examples, config) {
  const codes = Object.keys(ODCLOUD_ERRORS).filter((c) => examples.has(c));
  const rows = codes.map((c) => {
    const xs = examples.get(c);
    return `<tr><td><a href="#e${esc(c)}"><code>${esc(c)}</code></a></td><td>${[...new Set(xs.map((x) => x.snap.status))].map(esc).join(', ')}</td><td>${esc(ODCLOUD_ERRORS[c][0])}</td><td>${esc(ODCLOUD_ERRORS[c][1])}</td></tr>`;
  }).join('\n');
  const cards = codes.map((c) => `<section class="card" id="e${esc(c)}"><h2><code>${esc(c)}</code> ${esc(ODCLOUD_ERRORS[c][0])}</h2>
${examples.get(c).map(({ def, sample, snap }) => `<p class="sample-meta"><span class="chip err">HTTP ${esc(snap.status)}</span><a href="../apis/${esc(def.id)}.html#failures">${esc(def.name)}</a><span>${esc(sample.label)}</span><span>받은 날짜 <time datetime="${esc(snap.fetchedAt)}">${esc(kstStamp(new Date(snap.fetchedAt)))}</time></span></p>${codebox(highlight(pretty(snap.body, 'json'), 'json'))}`).join('\n')}</section>`).join('\n');
  const body = `
<p><a href="../pitfalls.html#error-codes">← 오류 코드 표</a></p>
<h1>odcloud형 오류 모음</h1>
<p class="lead">주소가 <code>api.odcloud.kr</code>인 API(국세청 사업자등록 상태조회, 청약홈, 파일데이터 API)는 오류 모양이 포털의 다른 API와 다르다. 코드 번호가 30, 12가 아니라 음수이거나 영어 낱말이고, HTTP 상태도 200이 아니다.</p>
<section class="card"><h2>한눈에</h2><div class="table-wrap"><table class="data"><thead><tr><th>오류</th><th>HTTP</th><th>뜻</th><th>할 일</th></tr></thead><tbody>
${rows}
</tbody></table></div>
<p class="evidence">모두 이 사이트의 키로 실제로 받은 응답이다. 받아 보지 않은 코드는 싣지 않았다.</p></section>
${cards}`;
  return page({ title: `odcloud형 오류 모음 (-401, -4, -5) | ${config.title}`, description: 'api.odcloud.kr API가 주는 오류 -401, -4, -5, BAD_JSON_REQUEST 등의 뜻과 실제로 받은 응답', rel: '../', current: 'pitfalls', body, config, path: 'errors/odcloud.html' });
}

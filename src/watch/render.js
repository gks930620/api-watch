// 상태판, API별 페이지, 글 페이지의 HTML을 만든다. 파일을 건드리지 않는다.
// 이 페이지들은 사이트의 status/ 아래에 놓인다. 사이트 맨 위(응답 모음)는 한 단계 위다.
import { describeEvent, LABELS } from './report.js';

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const kst = (iso) =>
  iso
    ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    : '';

const LIFECYCLE = { ended: '종료', moved: '이전', active: '조건 변경' };

const CSS = `
  /* 색은 응답 모음의 assets/style.css 변수를 따른다(밝게/어둡게 선택 포함). */
  :root { --fg:var(--text); --mute:var(--muted); --line:var(--border); --card:var(--surface-2);
    --okbg:var(--ok-soft); --warnbg:var(--warn-soft); --bad:var(--err); --badbg:var(--err-soft); --info:var(--accent); --infobg:var(--accent-soft); }
  body { font-size:15px; line-height:1.6; }
  main { max-width:1120px; }
  nav.sub { display:flex; flex-wrap:wrap; gap:4px 16px; font-size:14px; margin-bottom:20px; color:var(--mute); }
  h1 { font-size:26px; margin:0 0 4px; } h2 { font-size:18px; margin:40px 0 12px; } h3 { font-size:16px; margin:28px 0 8px; }
  p.lead { color:var(--mute); margin:0 0 20px; }
  ul.summary { list-style:none; padding:0; margin:0; display:flex; gap:8px; flex-wrap:wrap; }
  .pill { display:inline-block; padding:2px 10px; border-radius:999px; font-size:13px; white-space:nowrap; background:var(--card); }
  .pill.ok { color:var(--ok); background:var(--okbg); } .pill.gateway, .pill.doc { color:var(--info); background:var(--infobg); }
  .pill.error, .pill.down, .pill.ended { color:var(--bad); background:var(--badbg); }
  .pill.moved, .pill.active, .pill.unknown, .pill.denied, .pill.nokey { color:var(--warn); background:var(--warnbg); }
  .wrap { overflow-x:auto; border:1px solid var(--line); border-radius:10px; margin:12px 0; }
  table { border-collapse:collapse; width:100%; min-width:640px; }
  th, td { text-align:left; padding:9px 12px; border-bottom:1px solid var(--line); vertical-align:top; }
  tr:last-child td { border-bottom:0; } tr:target td { background:var(--infobg); }
  thead th { font-size:13px; color:var(--mute); font-weight:600; background:var(--card); }
  tr.group th { background:var(--card); font-size:13px; }
  td.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; } .nowrap { white-space:nowrap; }
  .sub { color:var(--mute); font-size:13px; } a { color:inherit; }
  code { background:var(--card); padding:1px 5px; border-radius:4px; font-size:13px; word-break:break-all; }
  article { max-width:760px; } article li { margin:4px 0; }
  blockquote { margin:12px 0; padding:8px 14px; border-left:3px solid var(--line); color:var(--mute); }
  main footer { margin-top:40px; color:var(--mute); font-size:13px; border-top:0; }
  p.gallery { margin:14px 0 0; padding:10px 14px; border:1px solid var(--line); border-radius:10px; background:var(--card); }
`;

/** 사이트 머리말의 제목. 응답 모음(site.config.json 의 title)과 같게 둔다. */
export const SITE_TITLE = '공공 API 실제 응답 모음';

/**
 * 모든 페이지가 쓰는 틀. root는 상태판 맨 위(status/)까지의 상대 경로('' 또는 '../'). 응답 모음은 그보다 한 단계 위에 있다.
 * 머리말, 밝게/어둡게 단추, 바닥글은 응답 모음과 같은 것을 쓴다(assets/style.css, assets/app.js).
 * url: 이 페이지의 공개 주소. 주면 대표 주소(canonical)를 적는다.
 */
export function layout({ title, description = '', root = '', body, url = '', siteTitle = SITE_TITLE }) {
  const top = `${root}../`;
  const menu = [['index.html', '실제 응답 모음'], ['pitfalls.html', '공통 함정'], ['status/index.html', 'API 상태판'], ['about.html', '이 사이트는']]
    .map(([href, label]) => `<a href="${top}${href}"${href === 'status/index.html' ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(siteTitle)}">
<meta property="og:title" content="${esc(title)}">
${description ? `<meta property="og:description" content="${esc(description)}">\n` : ''}<meta property="og:locale" content="ko_KR">
${url ? `<link rel="canonical" href="${esc(url)}">\n<meta property="og:url" content="${esc(url)}">\n` : ''}<link rel="alternate" type="application/atom+xml" title="한국 API 상태판 — 변경·장애·종료" href="${root}feed.xml">
<link rel="stylesheet" href="${top}assets/style.css">
<style>${CSS}</style>
<script>try{var t=localStorage.getItem('theme');if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>
</head>
<body>
<a class="skip" href="#main">본문으로</a>
<header class="top"><div class="top-in">
<a class="brand" href="${top}index.html">${esc(siteTitle)}</a>
<nav aria-label="주 메뉴">${menu}</nav>
<button class="btn" type="button" data-theme-toggle aria-label="밝게/어둡게 바꾸기">밝게/어둡게</button>
</div></header>
<main id="main">
<nav class="sub" aria-label="상태판 메뉴"><a href="${root}index.html">상태판 처음</a><a href="${root}index.html#posts">글</a><a href="${root}feed.xml">변경 알림 구독 (RSS)</a><a href="${root}status.json">status.json</a></nav>
${body}
</main>
<footer><div class="in">
<p>공공기관이나 공공데이터포털, 각 API 제공 기관이 운영·후원하는 사이트가 아니다. 한 곳에서 주기적으로 불러 본 결과이며, 점검하는 쪽의 네트워크 문제도 "응답 없음"으로 기록될 수 있다.</p>
</div></footer>
<script src="${top}assets/app.js"></script>
</body>
</html>
`;
}

const eventRows = (events, byId, root, withApi = true) =>
  events
    .map((ev) => {
      const api = byId.get(ev.api);
      const name = withApi ? `<td><a href="${root}api/${esc(ev.api)}.html">${esc(api?.name ?? ev.api)}</a></td>` : '';
      return `<tr><td class="nowrap">${esc(kst(ev.time))}</td>${name}<td>${esc(describeEvent(ev))}</td></tr>`;
    })
    .join('\n');

/** 상태판 첫 페이지. 각 API 줄의 id가 곧 앵커(#id)다. */
export function indexPage({ rows, events, posts, apis, gallery = new Map(), statusUrl = '' }) {
  const byId = new Map(apis.map((a) => [a.id, a]));
  const counts = {};
  for (const r of rows) counts[r.health] = (counts[r.health] ?? 0) + 1;
  const summaryHtml = Object.entries(LABELS)
    .filter(([key]) => counts[key])
    .map(([key, label]) => `<li class="pill ${key}"><b>${counts[key]}</b> ${esc(label)}</li>`)
    .join('');

  const known = rows.filter((r) => r.note);
  const knownHtml = known.length
    ? known
        .map(
          (r) => `<tr>
  <td><a href="api/${esc(r.id)}.html">${esc(r.name)}</a></td>
  <td class="nowrap"><span class="pill ${r.lifecycle}">${esc(LIFECYCLE[r.lifecycle])}</span>${r.endedAt || r.changedAt ? ` ${esc(r.endedAt ?? r.changedAt)}` : ''}</td>
  <td>${esc(r.note)}${r.source ? ` <a href="${esc(r.source)}">출처</a>` : ''}</td>
</tr>`,
        )
        .join('\n')
    : '<tr><td colspan="3">없음</td></tr>';

  const eventsHtml = events.length
    ? eventRows(events.slice(0, 40), byId, '')
    : '<tr><td colspan="3">아직 감지된 변경이 없습니다. 점검이 쌓이면 여기에 나타납니다.</td></tr>';

  const categories = [...new Set(rows.map((r) => r.category))];
  const tableHtml = categories
    .map((cat) => {
      const body = rows
        .filter((r) => r.category === cat)
        .map(
          (r) => `<tr id="${esc(r.id)}">
  <td><a href="api/${esc(r.id)}.html">${esc(r.name)}</a><div class="sub">${esc(r.provider)} · <a href="${esc(r.docs)}">문서</a>${gallery.has(r.id) ? ` · <a href="../${esc(gallery.get(r.id).href)}">실제 응답 보기</a>` : ''}</div></td>
  <td><span class="pill ${r.health}">${esc(LABELS[r.health])}</span></td>
  <td class="num">${r.uptime === null ? '–' : r.uptime.toFixed(1) + '%'}</td>
  <td class="num">${r.ms === null ? '–' : r.ms + ' ms'}</td>
  <td>${esc(r.depthLabel)}</td>
  <td class="nowrap">${esc(r.docModified ?? '–')}</td>
</tr>`,
        )
        .join('\n');
      return `<tr class="group"><th colspan="6">${esc(cat)}</th></tr>\n${body}`;
    })
    .join('\n');

  const postsHtml = posts.length
    ? `<ul>${posts.map((p) => `<li><a href="posts/${esc(p.slug)}.html">${esc(p.title)}</a> <span class="sub">${esc(p.updated ?? p.date)}</span></li>`).join('')}</ul>`
    : '<p class="sub">아직 글이 없습니다.</p>';

  // 응답 모음에 페이지가 있는 API. 요청 방법과 실제로 받은 응답을 볼 수 있다.
  const withGallery = rows.filter((r) => gallery.has(r.id));
  const galleryHtml = withGallery.length
    ? `<p class="gallery">실제 응답 보기: ${withGallery.map((r) => `<a href="../${esc(gallery.get(r.id).href)}">${esc(gallery.get(r.id).name)}</a>`).join(' · ')} <span class="sub">— 이 ${withGallery.length}개는 요청 방법과 실제로 받은 응답을 <a href="../index.html">실제 응답 모음</a>에 실었습니다.</span></p>`
    : '';

  const last = rows.map((r) => r.checkedAt).filter(Boolean).sort().at(-1);
  return layout({
    url: statusUrl ? `${statusUrl}/` : '',
    title: '한국 API 상태판',
    description: '한국에서 많이 쓰는 공개 API가 살아 있는지, 응답 구조와 문서가 바뀌었는지 주기적으로 확인한 결과',
    body: `  <h1>한국 API 상태판</h1>
  <p class="lead">한국에서 많이 쓰는 공개 API ${rows.length}개의 응답 상태와 구조 변경을 주기적으로 확인합니다. 마지막 점검 ${esc(kst(last))}</p>
  <ul class="summary">${summaryHtml}</ul>
  ${galleryHtml}

  <h2 id="posts">글</h2>
  ${postsHtml}

  <h2 id="known">알려진 종료 · 이전 · 조건 변경</h2>
  <div class="wrap"><table>
    <thead><tr><th>API</th><th>구분</th><th>내용</th></tr></thead>
    <tbody>${knownHtml}</tbody>
  </table></div>

  <h2 id="events">최근 감지된 변경</h2>
  <p class="sub">새 변경을 받아 보려면 <a href="feed.xml">feed.xml</a>을 RSS 리더에 등록하세요.</p>
  <div class="wrap"><table>
    <thead><tr><th>시각</th><th>API</th><th>내용</th></tr></thead>
    <tbody>${eventsHtml}</tbody>
  </table></div>

  <h2 id="all">전체 목록</h2>
  <div class="wrap"><table>
    <thead><tr><th>API</th><th>상태</th><th>30일 가동률</th><th>응답 시간</th><th>확인 수준</th><th>문서 수정일</th></tr></thead>
    <tbody>${tableHtml}</tbody>
  </table></div>

  <footer>
    <p><b>상태</b> — 정상: 실제 데이터를 받았습니다. 접속 확인: 키 없이 호출해 인증 오류 응답으로 서버가 살아 있는지만 봤습니다. 문서 확인: API는 부르지 않고 공식 문서 페이지가 열리는지와 수정일만 봤습니다. 오류 응답: 키를 넣어 호출했는데 오류가 돌아왔습니다. 키 없음: 키가 필요한데 등록되지 않아 호출하지 않았습니다.</p>
    <p><b>확인 수준</b> — 실제 데이터: 정상 응답을 받아 응답 구조까지 비교합니다. 접속만 확인: 서버가 응답하는지만 봅니다. 문서만 확인: 문서 페이지의 수정일 변화를 봅니다.</p>
    <p>한 곳에서만 점검하므로 점검하는 쪽의 네트워크 문제도 "응답 없음"으로 기록될 수 있습니다. 같은 내용을 <a href="status.json">status.json</a>으로도 제공합니다.</p>
  </footer>`,
  });
}

/** 프로브 주소를 화면에 보여 줄 때는 키 자리를 ***로 바꾼다. */
export const maskTemplate = (url) => url.replace(/\$\{(TODAY|YESTERDAY|YEAR)\}/g, '{$1}').replace(/\$\{[A-Z0-9_]+\}/g, '***');

/** API 하나의 페이지 (api/<id>.html). */
export function apiPage({ row, api, state, events, apis, gallery = new Map(), statusUrl = '' }) {
  const byId = new Map(apis.map((a) => [a.id, a]));
  const mine = events.filter((ev) => ev.api === api.id).slice(0, 50);
  const probesHtml = (api.probes ?? [])
    .map((p) => {
      const st = state[`${api.id}/${p.id}`] ?? {};
      const result = st.skipped
        ? '키 없음 (호출 안 함)'
        : st.error
          ? `응답 없음 (${st.error})`
          : st.status === undefined
            ? '–'
            : `HTTP ${st.status}${st.apiError ? ` · ${st.apiError}` : ''}${st.extract?.[0] ? ` · 수정일 ${st.extract[0]}` : ''}`;
      return `<tr><td class="nowrap">${esc(p.id)}</td><td class="nowrap">${p.kind === 'page' ? '문서 페이지' : 'API 호출'}</td><td><code>${esc((p.method ?? 'GET') + ' ' + maskTemplate(p.url))}</code></td><td>${esc(result)}</td><td class="nowrap">${esc(kst(st.checkedAt))}</td></tr>`;
    })
    .join('\n');
  const noteHtml = row.note
    ? `<p><span class="pill ${row.lifecycle}">${esc(LIFECYCLE[row.lifecycle])}</span>${row.endedAt || row.changedAt ? ` ${esc(row.endedAt ?? row.changedAt)}` : ''} — ${esc(row.note)}${row.source ? ` <a href="${esc(row.source)}">출처</a>` : ''}</p>`
    : '';
  return layout({
    url: statusUrl ? `${statusUrl}/api/${api.id}.html` : '',
    title: `${api.name} 상태 — 한국 API 상태판`,
    description: `${api.name}(${api.provider}) API의 현재 응답 상태, 가동률, 감지된 변경`,
    root: '../',
    body: `  <h1>${esc(api.name)}</h1>
  <p class="lead">${esc(api.provider)} · ${esc(api.category)} · <a href="${esc(api.docs)}">공식 문서</a>${api.portalId ? ` · 공공데이터포털 번호 ${esc(api.portalId)}` : ''} · id <code>${esc(api.id)}</code></p>
  <ul class="summary">
    <li class="pill ${row.health}">${esc(LABELS[row.health])}</li>
    <li class="pill">30일 가동률 ${row.uptime === null ? '–' : row.uptime.toFixed(1) + '%'}</li>
    <li class="pill">응답 시간 ${row.ms === null ? '–' : row.ms + ' ms'}</li>
    <li class="pill">${esc(row.depthLabel)}</li>
  </ul>
  ${gallery.has(api.id) ? `<p class="gallery"><a href="../../${esc(gallery.get(api.id).href)}">실제 응답 보기</a> <span class="sub">— 요청 방법, 실제로 받은 JSON·XML 응답, 실패 응답, 함정을 실제 응답 모음에 실었습니다.</span></p>` : ''}
  ${noteHtml}
  ${row.alarm ? `<p>응답에 종료 문구가 있습니다: <code>${esc(row.alarm)}</code></p>` : ''}

  <h2>점검 항목</h2>
  <div class="wrap"><table>
    <thead><tr><th>이름</th><th>종류</th><th>호출</th><th>최근 결과</th><th>점검 시각</th></tr></thead>
    <tbody>${probesHtml}</tbody>
  </table></div>

  <h2>감지된 변경</h2>
  <div class="wrap"><table>
    <thead><tr><th>시각</th><th>내용</th></tr></thead>
    <tbody>${mine.length ? eventRows(mine, byId, '../', false) : '<tr><td colspan="2">아직 감지된 변경이 없습니다.</td></tr>'}</tbody>
  </table></div>
  <footer><p><a href="../index.html#${esc(api.id)}">전체 목록에서 보기</a></p></footer>`,
  });
}

/** 글 페이지 (posts/<slug>.html). */
export function postPage({ post, html, statusUrl = '' }) {
  return layout({
    url: statusUrl ? `${statusUrl}/posts/${post.slug}.html` : '',
    title: `${post.title} — 한국 API 상태판`,
    description: post.description ?? '',
    root: '../',
    body: `<article>
<p class="sub">${esc(post.date)}${post.updated && post.updated !== post.date ? ` 작성 · ${esc(post.updated)} 고침` : ''}</p>
${html}
</article>`,
  });
}

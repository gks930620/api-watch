// 화면 조각을 만드는 작은 함수들: 줄바꿈 넣기, 색 입히기, 코드 상자, 페이지 틀.
import { esc } from './demos.js';

/** 한 줄로 온 JSON/XML에 줄바꿈과 들여쓰기만 넣는다. 이미 여러 줄이면 그대로 둔다. */
export function pretty(text, format) {
  const t = String(text ?? '').trim();
  if (t.split('\n').length > 3) return t;
  if (format === 'json') {
    try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t; }
  }
  if (!t.startsWith('<')) return t;
  const tokens = t.replace(/>\s*</g, '>\n<').split('\n');
  let depth = 0;
  const out = [];
  for (const tok of tokens) {
    const closing = /^<\//.test(tok);
    const selfContained = /^<\?|^<!|\/>$/.test(tok) || /^<[^/!?][^>]*>[^<]*<\/[^>]+>$/.test(tok);
    if (closing) depth = Math.max(0, depth - 1);
    out.push('  '.repeat(depth) + tok);
    if (!closing && !selfContained) depth++;
  }
  return out.join('\n');
}

/** 색 입히기. 글자는 모두 esc를 거친다. */
export function highlight(text, format) {
  const s = String(text ?? '');
  let out = '';
  let last = 0;
  const re = format === 'xml'
    ? /<\/?[A-Za-z_?!][^>]*>/g
    : /("(?:[^"\\]|\\.)*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const m of s.matchAll(re)) {
    out += esc(s.slice(last, m.index));
    if (format === 'xml') out += `<span class="tok-tag">${esc(m[0])}</span>`;
    else if (m[1]) out += m[2] ? `<span class="tok-key">${esc(m[1])}</span>${esc(m[2])}` : `<span class="tok-str">${esc(m[1])}</span>`;
    else if (/^[tfn]/.test(m[0])) out += `<span class="tok-kw">${m[0]}</span>`;
    else out += `<span class="tok-num">${m[0]}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
}

let uid = 0;
export function resetIds() { uid = 0; }
export function codebox(html, { wrap = false, id = null } = {}) {
  const cid = id ?? `c${++uid}`;
  return `<div class="codebox"><button class="btn copy" type="button" data-copy="${cid}">복사</button><pre${wrap ? ' class="wrap"' : ''} tabindex="0"><code id="${cid}">${html}</code></pre></div>`;
}

export function page({ title, description, rel, current, body, config, path = '' }) {
  const base = config.siteUrl ? String(config.siteUrl).replace(/\/+$/, '') : null;
  const canonical = base ? `${base}/${path === 'index.html' ? '' : path}` : null;
  const nav = [['index.html', '실제 응답 모음', 'index'], ['pitfalls.html', '공통 함정', 'pitfalls'], ['status/index.html', 'API 상태판', 'status'], ['about.html', '이 사이트는', 'about']]
    .map(([href, label, key]) => `<a href="${rel}${href}"${current === key ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="${path === 'index.html' ? 'website' : 'article'}">
<meta property="og:site_name" content="${esc(config.title)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:locale" content="ko_KR">${canonical ? `\n<link rel="canonical" href="${esc(canonical)}">\n<meta property="og:url" content="${esc(canonical)}">` : ''}
<link rel="alternate" type="application/atom+xml" title="한국 API 상태판 — 변경·장애·종료" href="${rel}status/feed.xml">
<link rel="stylesheet" href="${rel}assets/style.css">
<script>try{var t=localStorage.getItem('theme');if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>
</head>
<body>
<a class="skip" href="#main">본문으로</a>
<header class="top"><div class="top-in">
<a class="brand" href="${rel}index.html">${esc(config.title)}</a>
<nav aria-label="주 메뉴">${nav}</nav>
<button class="btn" type="button" data-theme-toggle aria-label="밝게/어둡게 바꾸기">밝게/어둡게</button>
</div></header>
<main id="main">
${body}
</main>
<footer><div class="in">
<p>공공기관이나 공공데이터포털이 운영·후원하는 사이트가 아니다. 개인이 자기 키로 받은 응답을 출처와 받은 날짜와 함께 실은 것이다. 응답은 받은 시점의 것이며 지금의 값과 다를 수 있다.</p>
<p>자료 출처: 공공데이터포털(data.go.kr)의 각 제공 기관. API별 출처와 이용허락범위는 각 페이지 "한눈에"와 <a href="${rel}about.html">이 사이트는</a>에 적었다.</p>
</div></footer>
<script src="${rel}assets/app.js"></script>
</body>
</html>
`;
}

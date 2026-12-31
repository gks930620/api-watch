// 공공데이터포털 상세 페이지(https://www.data.go.kr/data/<번호>/openapi.do)에서
// 기본 정보와 API 명세를 뽑는다. 페이지는 남이 만든 글이므로 값으로만 읽고, 실행하지 않는다.
// 명세는 페이지 안의 `const swaggerJson = \`...\`;` 에 들어 있다(Swagger 2.0 + 포털이 덧붙인 reqList/resList).

const strip = (s) => s
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ');

/** 템플릿 문자열(`...`)의 이스케이프를 푼다. eval 하지 않는다. */
export function unescapeTemplate(s) {
  const map = { n: '\n', r: '\r', t: '\t', '`': '`', $: '$', '\\': '\\', '"': '\\"', "'": "'", '/': '/' };
  return s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, c) => {
    if (c[0] === 'u' && c.length > 1) return `\\${c}`; // JSON 이 다시 읽는다
    if (c[0] === 'x' && c.length === 3) return String.fromCharCode(parseInt(c.slice(1), 16));
    return map[c] ?? c;
  });
}

/** 페이지에서 swaggerJson 을 꺼내 객체로 돌려준다. 없거나 깨졌으면 null. */
export function swaggerOf(html) {
  const m = /const\s+swaggerJson\s*=\s*`([\s\S]*?)`\s*;/.exec(html);
  if (!m || !m[1].trim()) return null;
  const raw = m[1];
  for (const text of [unescapeTemplate(raw), raw]) {
    try { return JSON.parse(text); } catch { /* 다음 방법 */ }
  }
  return null;
}

/** 본문 글에서 "이름 값 다음이름" 꼴로 값을 꺼낸다. */
function field(text, label, next) {
  const i = text.indexOf(`${label} `);
  if (i < 0) return null;
  const rest = text.slice(i + label.length + 1);
  let end = rest.length;
  for (const n of next) {
    const j = rest.indexOf(` ${n}`);
    if (j >= 0 && j < end) end = j;
  }
  const v = rest.slice(0, Math.min(end, 300)).trim();
  return v || null;
}

/** 상세 페이지 → { meta, swagger }. */
export function parsePortalPage(html) {
  const text = strip(html);
  const title = (/<title>([^<|]+)/.exec(html)?.[1] ?? '').trim();
  const meta = {
    title,
    provider: field(text, '제공기관', ['관리부서명', '관리부서']),
    classification: field(text, '분류체계', ['제공기관']),
    apiType: field(text, 'API 유형', ['데이터 포맷']),
    dataFormat: field(text, '데이터 포맷', ['공간범위', '시간범위', '키워드']),
    keywords: field(text, '키워드', ['활용신청 수', '등록일']),
    applyCount: Number((field(text, '활용신청 수', ['등록일']) ?? '').replace(/[^\d]/g, '')) || null,
    registeredAt: field(text, '등록일', ['수정일']),
    modifiedAt: /"dateModified":"([0-9-]+)"/.exec(html)?.[1] ?? field(text, '수정일', ['이용 조건']),
    cost: field(text, '비용부과유무', ['업데이트 주기']),
    updateCycle: field(text, '업데이트 주기', ['이용허락범위']),
    license: field(text, '이용허락범위 이용허락범위', ['심의유형']) ?? field(text, '이용허락범위', ['심의유형']),
    approval: field(text, '심의유형', ['트래픽', '참고문서']),
    traffic: field(text, '트래픽', ['참고문서', '표준 메타데이터']),
  };
  return { meta, swagger: swaggerOf(html) };
}

/** 이용허락범위가 이 사이트에 실을 수 있는 것인지. "제한 없음" 또는 공공누리 제1유형(출처표시)만. */
export function licenseAllowed(license) {
  const s = String(license ?? '');
  if (/제한\s*없음/.test(s)) return true;
  if (/제\s*1\s*유형|출처\s*표시\s*\(?제?\s*1/.test(s) && !/제\s*[234]\s*유형|상업적\s*이용\s*금지|변경\s*금지/.test(s)) return true;
  return false;
}

/**
 * swagger 에서 기능(operation) 목록을 뽑는다. 포털이 덧붙인 swaggerOprtinVOs(기능 이름, 주소, reqList, resList)를 먼저 쓰고,
 * 없으면 Swagger 의 paths 를 쓴다. 변수 설명·필수 여부는 paths 의 parameters(경로 단위 포함)로 채운다.
 * 각 기능: { name, desc, method, url, params: [{name, desc, required, example, type, in}], fields: [{path, name, desc, type}] }
 */
export function operationsOf(swagger) {
  if (!swagger) return [];
  const host = String(swagger.host ?? '').replace(/\/+$/, '');
  const base = String(swagger.basePath ?? '').replace(/\/+$/, '');
  const scheme = (swagger.schemes ?? []).includes('https') ? 'https' : (swagger.schemes?.[0] ?? 'https');
  const urlOf = (path) => `${scheme}://${host}${base}${path.startsWith('/') ? path : `/${path}`}`;

  // paths 의 parameters: 경로 단위 + 기능 단위
  const swParams = new Map();
  const methods = new Map();
  for (const [path, item] of Object.entries(swagger.paths ?? {})) {
    const shared = Array.isArray(item?.parameters) ? item.parameters : [];
    for (const [m, op] of Object.entries(item ?? {})) {
      if (!['get', 'post'].includes(m)) continue;
      methods.set(path, m.toUpperCase());
      swParams.set(path, [...shared, ...(Array.isArray(op?.parameters) ? op.parameters : [])]);
      if (op?.operationId) { swParams.set(`#${op.operationId}`, swParams.get(path)); methods.set(`#${op.operationId}`, m.toUpperCase()); }
    }
  }
  const toParams = (req, sw) => {
    const names = new Set();
    const params = [];
    for (const p of req.length ? req : sw) {
      const name = p.paramtrNm ?? p.name;
      if (!name || names.has(name)) continue;
      names.add(name);
      const s = sw.find((x) => x.name === name) ?? {};
      params.push({
        name,
        desc: String(p.paramtrDc ?? s.description ?? '').trim(),
        required: p.paramtrDivision ? p.paramtrDivision === '필수' : Boolean(s.required),
        example: p.paramtrBassValue ?? s.default ?? s['x-example'] ?? null,
        type: p.paramtrTy ?? s.type ?? null,
        in: s.in ?? 'query',
      });
    }
    return params;
  };
  const toFields = (resList) => {
    const fields = [];
    const walk = (list, prefix) => {
      for (const x of list ?? []) {
        if (!x?.paramtrNm) continue;
        const p = prefix ? `${prefix}.${x.paramtrNm}` : x.paramtrNm;
        fields.push({ path: p, name: x.paramtrNm, desc: String(x.paramtrDc ?? '').trim(), type: x.paramtrTy ?? null });
        walk(x.subParam, p);
      }
    };
    walk(resList, '');
    return fields;
  };

  const vos = Array.isArray(swagger.swaggerOprtinVOs) ? swagger.swaggerOprtinVOs : [];
  // 버전 꼬리(2, V5, 2.8, _2)를 뗀 이름. 기능 목록(gwSvcNm)과 paths 경로를 짝지을 때 쓴다.
  const norm = (s) => String(s ?? '').replace(/^\/+/, '').toLowerCase().replace(/(_?v?\d+(\.\d+)*)+$/, '');
  const pathKeys = Object.keys(swagger.paths ?? {});
  const hostHasService = /\/[^/]+\/[^/]+$/.test(host); // apis.data.go.kr/<기관>/<서비스>
  if (vos.length) {
    // 부르는 주소는 게이트웨이(host) + paths 의 경로다. 기능 목록의 gwSvcNm 은 옛 이름으로 남아 있는 일이 많아
    // (getPbancList ↔ /getPbancList2, getAirDiffusionIdxV4 ↔ /getAirDiffusionIdxV5) 버전 꼬리를 떼고 짝짓는다.
    // oprtinUrl 은 기관 내부 서버 주소라 밖에서 닿지 않는다. 다른 꼴(altUrls)로만 쓴다.
    const used = new Set();
    const ops = vos.filter((v) => v?.gwSvcNm || v?.oprtinUrl).map((v) => {
      const inner = /^https?:/.test(v.oprtinUrl ?? '') ? new URL(v.oprtinUrl).pathname.split('/').filter(Boolean) : [];
      const gw = v.gwSvcNm ? `/${String(v.gwSvcNm).replace(/^\/+/, '')}` : null;
      const match = (gw && pathKeys.includes(gw) ? gw : null)
        ?? pathKeys.find((p) => !used.has(p) && [v.gwSvcNm, v.operationId, inner.at(-1)].some((n) => n && norm(p) === norm(n)));
      if (match) used.add(match);
      const path = match ?? gw ?? `/${inner.at(-1) ?? ''}`;
      const sw = swParams.get(path) ?? swParams.get(`#${v.operationId}`) ?? [];
      const alts = [gw, inner.length ? `/${inner.at(-1)}` : null].filter((p) => p && p !== path).map(urlOf);
      // host 에 서비스 이름이 없을 때(apis.data.go.kr/1613000/): 내부 주소의 서비스 이름을 끼워 본다(같은 버전 꼬리도)
      if (!hostHasService && inner.length >= 2) {
        const svc = inner.at(-2);
        const tail = /((_?v?\d+(\.\d+)*)+)$/i.exec(path.slice(1))?.[1] ?? '';
        for (const s of new Set([`${svc}${tail}`, svc])) alts.push(`${scheme}://${host.replace(/\/+$/, '')}/${s}${path}`);
      }
      return {
        name: String(v.oprtinNm ?? v.operationId ?? path).trim(),
        desc: String(v.oprtinDc ?? '').trim(),
        method: methods.get(path) ?? methods.get(`#${v.operationId}`) ?? 'GET',
        url: urlOf(path),
        altUrls: [...new Set(alts)],
        params: toParams(Array.isArray(v.reqList) ? v.reqList : [], sw),
        fields: toFields(v.resList),
      };
    });
    // 기능 목록에 없는 paths 경로도 기능으로 더한다(변수는 Swagger 의 parameters).
    for (const p of pathKeys) {
      if (used.has(p) || ops.some((o) => o.url === urlOf(p))) continue;
      const op = Object.values(swagger.paths[p] ?? {}).find((x) => x && typeof x === 'object' && !Array.isArray(x)) ?? {};
      ops.push({ name: String(op.summary ?? op.operationId ?? p).trim(), desc: String(op.description ?? '').trim(), method: methods.get(p) ?? 'GET', url: urlOf(p), altUrls: [], params: toParams([], swParams.get(p) ?? []), fields: [] });
    }
    return ops;
  }
  const out = [];
  for (const [path, item] of Object.entries(swagger.paths ?? {})) {
    for (const [m, op] of Object.entries(item ?? {})) {
      if (!['get', 'post'].includes(m)) continue;
      out.push({ name: String(op.summary ?? op.operationId ?? path).trim(), desc: String(op.description ?? '').trim(), method: m.toUpperCase(), url: urlOf(path), params: toParams([], swParams.get(path) ?? []), fields: [] });
    }
  }
  return out;
}

/**
 * 예전 방식 페이지(swaggerJson 이 비어 있음): 첫 기능의 상세가 HTML 표로 들어 있다.
 * "요청주소", 요청변수 표(국문명, 영문명, 크기, 구분(필/옵), 샘플, 설명), 출력결과 표를 읽는다.
 */
export function legacyOperation(html) {
  const d = html.indexOf('id="apiDetailFunctionDiv"');
  if (d < 0) return null;
  const end = html.indexOf('<script', d);
  const name = strip(/<option[^>]*selected[^>]*>([^<]*)</.exec(html)?.[1] ?? /id="open_api_detail_select"[\s\S]*?<option[^>]*>([^<]*)</.exec(html)?.[1] ?? '').trim();
  return legacyFragment(html.slice(d, end < 0 ? undefined : end), name);
}

/**
 * 기능 상세 조각(첫 기능은 페이지 안, 나머지는 selectApiDetailFunction.do 가 돌려주는 HTML)을 읽는다.
 * 요청 주소는 "요청주소" 칸, 비어 있으면 "서비스 URL" 칸(기능 이름까지 들어 있는 주소)을 쓴다.
 */
export function legacyFragment(part, name = '') {
  const text = strip(part);
  const url = /요청주소\s+(https?:\/\/\S+)/.exec(text)?.[1] ?? /서비스 URL\s+(https?:\/\/\S+)/.exec(text)?.[1] ?? null;
  if (!url) return null;
  const heading = strip(/class="detail-operation-heading"[^>]*>([\s\S]*?)</.exec(part)?.[1] ?? '').trim();
  const tables = [...part.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => [...m[0].matchAll(/<tr[\s\S]*?<\/tr>/g)]
    .map((r) => [...r[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => strip(c[1]).trim()))
    .filter((cells) => cells.length >= 6));
  const rows = (i) => (tables[i] ?? []).filter((c) => !/항목명/.test(c[0]) && c[1] && /^[A-Za-z_][\w.-]*$/.test(c[1]));
  const params = rows(0).map((c) => ({ name: c[1], desc: c[5] || c[0], required: /^필/.test(c[3]), example: c[4] === '-' || c[4] === '' ? null : c[4], type: null, in: 'query' }));
  const fields = rows(1).map((c) => ({ path: c[1], name: c[1], desc: c[5] || c[0], type: null, sample: c[4] }));
  return { name: heading || name, desc: '', method: 'GET', url, params, fields, legacy: true };
}

/** 예전 방식 페이지의 기능 목록(select 의 option)과 상세를 불러올 때 쓰는 번호들. */
export function legacyOptions(html) {
  const sel = /id="open_api_detail_select"[\s\S]*?<\/select>/.exec(html)?.[0] ?? '';
  return {
    options: [...sel.matchAll(/<option value="(\d+)"[^>]*>([^<]*)</g)].map((m) => ({ seq: m[1], name: strip(m[2]).trim() })),
    detailPk: /id="publicDataDetailPk" value="([^"]+)"/.exec(html)?.[1] ?? null,
    publicDataPk: /id="publicDataPk" value="(\d+)"/.exec(html)?.[1] ?? null,
  };
}

/** 상세 페이지 하나 → { meta, source, ops }. source: 'swagger' | 'legacy' | 'none' */
export function specOf(html, fragments = new Map()) {
  const { meta, swagger } = parsePortalPage(html);
  let ops = operationsOf(swagger);
  let source = 'swagger';
  if (!ops.length) {
    const l = legacyOperation(html);
    ops = l ? [l] : [];
    // 예전 방식: 나머지 기능의 상세(받아 둔 조각)도 기능으로 더한다
    const { options } = legacyOptions(html);
    for (const o of options.slice(1)) {
      const f = fragments.get(o.seq);
      const op = f ? legacyFragment(f, o.name) : null;
      if (op && !ops.some((x) => x.url === op.url)) ops.push(op);
    }
    source = ops.length ? 'legacy' : 'none';
  }
  if (source === 'none' && /infuser\.odcloud\.kr/.test(html)) source = 'odcloud';
  return { meta, source, ops };
}

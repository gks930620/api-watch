// 응답 본문에서 "구조"만 뽑아 비교한다. 값은 보지 않는다.
// 구조는 { 경로: 타입 } 형태의 평평한 객체다. 타입을 알 수 없으면(null, XML) null로 둔다.

const ROOT = '$';

/** JSON 값의 구조를 뽑는다. 배열은 앞쪽 원소 여러 개를 합쳐 선택 필드를 놓치지 않게 한다. */
export function jsonShape(value, { maxDepth = 8, sample = 20 } = {}) {
  const out = {};

  const set = (path, type) => {
    const prev = out[path];
    if (prev === undefined || prev === null) out[path] = type;
    else if (type !== null && prev !== type) out[path] = 'mixed';
  };

  const walk = (v, path, depth) => {
    if (v === null || v === undefined) return set(path, null);
    if (Array.isArray(v)) {
      set(path, 'array');
      if (depth >= maxDepth) return;
      for (const el of v.slice(0, sample)) walk(el, `${path}[]`, depth + 1);
      return;
    }
    if (typeof v === 'object') {
      set(path, 'object');
      if (depth >= maxDepth) return;
      for (const key of Object.keys(v)) walk(v[key], `${path}.${key}`, depth + 1);
      return;
    }
    set(path, typeof v);
  };

  walk(value, ROOT, 0);
  return out;
}

/** XML 본문의 태그 경로 집합을 뽑는다. 파서를 쓰지 않고 태그 여닫힘만 따라간다. */
export function xmlShape(text, { maxDepth = 12 } = {}) {
  const out = {};
  const stack = [];
  const tag = /<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  const body = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');

  for (const m of body.matchAll(tag)) {
    const [, closing, name, , selfClosing] = m;
    if (closing) {
      const at = stack.lastIndexOf(name);
      if (at !== -1) stack.length = at;
      continue;
    }
    if (stack.length < maxDepth) out[[...stack, name].join('/')] = null;
    if (!selfClosing) stack.push(name);
  }
  return out;
}

/** 본문 형식을 판별하고 구조를 뽑는다. HTML과 일반 텍스트는 구조를 비교하지 않는다. */
export function fingerprint(body) {
  const text = body.trimStart();
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      return { format: 'json', shape: jsonShape(JSON.parse(text)) };
    } catch {
      return { format: 'text', shape: null };
    }
  }
  if (text.startsWith('<')) {
    if (/^<!doctype html|^<html[\s>]/i.test(text)) return { format: 'html', shape: null };
    return { format: 'xml', shape: xmlShape(text) };
  }
  return { format: text ? 'text' : 'empty', shape: null };
}

/**
 * 누적된 기준 구조(known)에 이번 구조(current)를 반영하고 달라진 점을 돌려준다.
 *
 * 선택 필드가 가끔 빠지는 것을 변경으로 오인하지 않도록, 필드가 사라진 것은
 * removeAfterMs 동안 계속 안 보였을 때만 "삭제"로 본다.
 *
 * 그 시간은 "마지막으로 본 때"가 아니라 "점검에서 처음 빠진 것을 본 때"(missingSince)부터 잰다.
 * 점검을 며칠 쉰 뒤 첫 점검에서 선택 필드가 한 번 빠졌다고 바로 삭제로 보지 않기 위해서다.
 *
 * known 형태: { paths: {경로: 타입}, lastSeen: {경로: ISO 시각}, missingSince: {경로: ISO 시각} }
 */
export function mergeShape(known, current, now, { removeAfterMs = 72 * 3600 * 1000 } = {}) {
  const diff = { added: [], removed: [], changed: [] };
  const first = !known;
  const next = known
    ? { paths: { ...known.paths }, lastSeen: { ...known.lastSeen }, missingSince: { ...known.missingSince } }
    : { paths: {}, lastSeen: {}, missingSince: {} };
  const stamp = new Date(now).toISOString();

  for (const [path, type] of Object.entries(current)) {
    if (!(path in next.paths)) {
      if (!first) diff.added.push(path);
      next.paths[path] = type;
    } else {
      const prev = next.paths[path];
      if (prev === null) next.paths[path] = type;
      else if (type !== null && prev !== type) {
        diff.changed.push({ path, from: prev, to: type });
        next.paths[path] = type;
      }
    }
    next.lastSeen[path] = stamp;
    delete next.missingSince[path];
  }

  for (const path of Object.keys(next.paths)) {
    if (path in current) continue;
    next.missingSince[path] ??= stamp;
    if (now - Date.parse(next.missingSince[path]) > removeAfterMs) {
      diff.removed.push(path);
      delete next.paths[path];
      delete next.lastSeen[path];
      delete next.missingSince[path];
    }
  }

  const changed = diff.added.length + diff.removed.length + diff.changed.length > 0;
  return { next, diff, changed };
}

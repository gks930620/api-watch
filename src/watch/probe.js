import { fingerprint } from './fingerprint.js';
import { makeScrubber } from './redact.js';
import { readText } from '../decode.js';
import { expandTokens } from '../defs.js';
import { classify } from '../auto/discover.js';

const USER_AGENT = 'api-watch/0.2 (status monitor)';
const TIMEOUT_MS = 15_000;
const MAX_BODY = 2_000_000;

// API가 종료됐을 때 본문에 흔히 나오는 문구. HTML 페이지에는 적용하지 않는다(공지 목록에 걸린다).
const END_NOTICE = /서비스[^.\n"]{0,20}종료|종료되었습니다|종료 ?되었|폐지되었|deprecated|no longer (available|supported)|has been (shut ?down|discontinued|retired)/i;

const ymd = (ms) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ms))
    .replaceAll('-', '');

/** 프로브 주소에 쓸 수 있는 날짜 변수. 한국 시간 기준 yyyymmdd. */
export function builtins(now = Date.now()) {
  return { TODAY: ymd(now), YESTERDAY: ymd(now - 24 * 3600 * 1000), YEAR: ymd(now).slice(0, 4) };
}

/**
 * 포털 키는 "Encoding"(이미 인코딩된 것)과 "Decoding"(원문) 두 가지로 발급된다.
 * 어느 쪽이 들어와도 정확히 한 번만 인코딩되도록 먼저 끝까지 디코딩한다.
 */
function decodeFully(value) {
  let v = value;
  for (let i = 0; i < 3 && /%[0-9A-Fa-f]{2}/.test(v); i++) {
    try {
      const d = decodeURIComponent(v);
      if (d === v) break;
      v = d;
    } catch {
      break;
    }
  }
  return v;
}

/**
 * `${NAME}` 자리를 환경 변수로 채운다. 값이 없는 변수 이름을 missing에 모은다.
 * encode가 참이면 URL에 넣을 수 있게 인코딩한다.
 */
export function expand(template, env, missing = new Set(), encode = true) {
  return template.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name) => {
    const value = env[name];
    if (!value) {
      missing.add(name);
      return '';
    }
    return encode ? encodeURIComponent(decodeFully(value)) : value;
  });
}

/** 프로브가 참조하는 환경 변수 이름(날짜 변수 제외). */
export function probeKeyNames(probe) {
  const text = probe.url + JSON.stringify(probe.headers ?? {}) + JSON.stringify(probe.body ?? '');
  const dates = builtins(0);
  return [...new Set([...text.matchAll(/\$\{([A-Z0-9_]+)\}/g)].map((m) => m[1]))].filter((n) => !(n in dates));
}

/** 오류 응답에서 사유를 짧게 뽑는다. 포털 표준 봉투(XML/JSON)와 odcloud 형식을 안다. */
export function reasonOf(text, status) {
  const pick = (re) => text.match(re)?.[1]?.trim();
  const reason =
    pick(/<returnAuthMsg>([^<]+)</) ??
    pick(/<resultMsg>([^<]+)</) ??
    pick(/"resultMsg"\s*:\s*"([^"]+)"/) ??
    pick(/"(?:msg|message|errMsg)"\s*:\s*"([^"]+)"/) ??
    (/^[\w .,:-]{1,60}$/.test(text.trim()) ? text.trim() : undefined);
  return (reason ?? `HTTP ${status}`).slice(0, 120);
}

/**
 * 프로브 하나를 실행한다.
 * - 키가 꼭 필요한 프로브(requireKey)인데 키가 없으면 호출하지 않고 skipped: 'nokey'를 돌려준다.
 * - 네트워크 단계에서 실패하면 error에 사유를 담고, 응답을 받았으면 상태 코드와 구조를 담는다.
 * - 결과의 모든 문자열에서 키를 지운다.
 */
export async function runProbe(probe, env = process.env, now = Date.now()) {
  const vars = { ...env, ...builtins(now) };
  const keyNames = probeKeyNames(probe);
  const lacking = keyNames.filter((n) => !env[n]);
  if (probe.requireKey && lacking.length > 0) return { skipped: 'nokey', keyed: false };

  const scrub = makeScrubber(keyNames.map((n) => env[n]).filter(Boolean));
  const missing = new Set();
  // 자동으로 붙인 점검의 날짜 표시({today-3} 등)는 응답 모음과 같은 규칙으로 바꾼다.
  const url = expand(probe.auto ? expandTokens(probe.url, new Date(now)) : probe.url, vars, missing);
  const headers = { 'user-agent': USER_AGENT, accept: '*/*' };
  for (const [name, value] of Object.entries(probe.headers ?? {})) {
    const absent = new Set();
    const filled = expand(value, vars, absent, false);
    // 키가 없으면 헤더 자체를 보내지 않는다. 빈 인증 헤더는 서버마다 다르게 처리한다.
    if (absent.size === 0) headers[name] = filled;
    for (const n of absent) missing.add(n);
  }
  const init = { method: probe.method ?? 'GET', headers, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) };
  if (probe.body !== undefined) {
    init.body = typeof probe.body === 'string' ? probe.body : JSON.stringify(probe.body);
    headers['content-type'] = 'application/json';
  }

  const started = performance.now();
  try {
    const res = await fetch(url, init);
    // 원본이 오류 메시지에 호출 주소나 키를 되돌려 보내는 경우가 있다. 본문을 읽자마자 키부터 지운다.
    const text = scrub((await readText(res)).slice(0, MAX_BODY));
    const ms = Math.round(performance.now() - started);
    const { format, shape } = fingerprint(text);

    const result = { status: res.status, ms, format, shape, keyed: missing.size === 0 };

    if (probe.pattern) {
      const found = [...text.matchAll(new RegExp(probe.pattern, 'g'))].map((m) => m[1] ?? m[0]);
      result.extract = [...new Set(found)].slice(0, 5);
    }
    // expect: 정상 응답이면 본문에 반드시 있어야 하는 모양. 없으면 "오류 응답"으로 본다.
    if (probe.expect && (res.status >= 400 || !new RegExp(probe.expect).test(text))) {
      result.apiError = reasonOf(text, res.status);
    }
    // 자동으로 붙인 점검은 구조를 견주지 않는다(그날그날 자료에 따라 필드가 달라진다). 오류 응답인지만 본다. 0건(03)은 살아 있는 것이다.
    if (probe.auto) {
      result.shape = null;
      const c = classify(res.status, res.headers.get('content-type'), text);
      if (['key', 'error', 'http', 'bad-format'].includes(c.kind) && !/^(INFO-)?0?3$/.test(c.code ?? '')) result.apiError = reasonOf(text, res.status);
    }
    if (format !== 'html' && !probe.auto) {
      const hit = text.slice(0, 5000).match(END_NOTICE);
      if (hit) result.alarm = snippet(text, hit.index);
    }
    return result;
  } catch (err) {
    // 오류 메시지에는 호출 주소가 섞일 수 있다. 코드만 남기고, 메시지를 쓸 때는 키를 지운다.
    const reason = err?.name === 'TimeoutError' ? 'timeout' : (err?.cause?.code ?? scrub(String(err?.message ?? 'error')).slice(0, 80));
    return { error: reason, ms: Math.round(performance.now() - started), keyed: missing.size === 0 };
  }
}

function snippet(text, index) {
  return text
    .slice(Math.max(0, index - 60), index + 80)
    .replace(/\s+/g, ' ')
    .trim();
}

/** 동시에 limit개씩 실행한다. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

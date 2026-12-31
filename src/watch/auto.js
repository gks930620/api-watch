// 문서 페이지만 보던 공공데이터포털 API에 실제 호출 점검을 붙인다. 요청은 자동 페이지의 카탈로그(auto/catalog.json)에서 가져온다.
// 등록부(watch/apis.json)는 고치지 않는다. 카탈로그가 바뀌면 점검도 따라 바뀐다.
import { requestLooksLikeKey, cleanUrl } from '../auto/defs.js';
import { decodeExample } from '../auto/discover.js';

/** 개발계정 하루 한도가 이보다 작으면 붙이지 않는다(응답 받기와 나눠 써야 한다). */
const MIN_DAILY = 100;

const encodeKeepingTokens = (v) => encodeURIComponent(v).replace(/%7B((?:today|isodate|dotdate|year|month|ym|midfcst)(?:(?:%2B|-)\d+)?)%7D/g, (_, t) => `{${t.replace('%2B', '+')}}`);

/** 카탈로그 항목 하나로 만든 점검 항목. 붙일 수 없으면 null. */
export function autoProbe(e) {
  if (!e || e.status !== 'ok' || !e.op?.url || requestLooksLikeKey(e)) return null;
  const url = cleanUrl(e.op.url);
  // http 주소는 키가 암호화되지 않은 채 나간다. 날마다 부르지 않는다.
  if (!url.startsWith('https://')) return null;
  const daily = Number(/개발계정\s*:\s*([\d,]+)/.exec(e.traffic ?? '')?.[1]?.replaceAll(',', '') ?? NaN);
  if (daily < MIN_DAILY) return null;
  const query = e.query.map(([k, v]) => `${encodeURIComponent(k)}=${encodeKeepingTokens(decodeExample(String(v)))}`);
  return { id: 'data', kind: 'api', depth: 'full', requireKey: true, auto: true, url: `${url}?${[`${e.keyParam}=\${DATA_GO_KR_KEY}`, ...query].join('&')}` };
}

/** 등록부의 API 가운데 실제 호출 점검이 없는 포털 API에 자동 점검을 붙인 새 목록을 돌려준다. */
export function withAutoProbes(apis, catalog) {
  const byPortal = new Map((catalog ?? []).map((e) => [e.portalId, e]));
  return apis.map((api) => {
    if (!api.portalId || api.lifecycle === 'ended' || (api.probes ?? []).some((p) => p.kind === 'api')) return api;
    const probe = autoProbe(byPortal.get(api.portalId));
    return probe ? { ...api, probes: [probe, ...(api.probes ?? [])] } : api;
  });
}

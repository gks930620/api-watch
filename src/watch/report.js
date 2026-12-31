// 상태·기록을 화면에 보여 줄 요약으로 바꾼다. 파일을 건드리지 않는다.

export const LABELS = {
  ok: '정상',
  gateway: '접속 확인',
  doc: '문서 확인',
  denied: '오류 응답',
  nokey: '키 없음',
  error: '서버 오류',
  down: '응답 없음',
  ended: '종료',
  unknown: '미확인',
};

const UPTIME_DAYS = 30;

/** API별 요약 한 줄을 만든다. */
export function summarize(apis, state, history, now) {
  const cutoff = now - UPTIME_DAYS * 24 * 3600 * 1000;
  const tally = new Map();
  for (const row of history) {
    if (Date.parse(row.t) < cutoff) continue;
    const t = tally.get(row.k) ?? { ok: 0, total: 0 };
    t.total += 1;
    if (row.ok) t.ok += 1;
    tally.set(row.k, t);
  }

  return apis.map((api) => {
    const probes = api.probes ?? [];
    const apiProbes = probes.filter((p) => p.kind === 'api');
    const main = apiProbes[0] ?? probes[0];
    const mainState = main ? state[`${api.id}/${main.id}`] : undefined;
    const docProbe = probes.find((p) => p.kind === 'page');
    const docState = docProbe ? state[`${api.id}/${docProbe.id}`] : undefined;

    // 가동률은 API 프로브가 있으면 그것만, 없으면 문서 프로브로 계산한다.
    const counted = (apiProbes.length ? apiProbes : probes).map((p) => tally.get(`${api.id}/${p.id}`)).filter(Boolean);
    const ok = counted.reduce((n, t) => n + t.ok, 0);
    const total = counted.reduce((n, t) => n + t.total, 0);

    return {
      id: api.id,
      portalId: api.portalId ?? null,
      name: api.name,
      provider: api.provider,
      category: api.category,
      docs: api.docs,
      lifecycle: api.lifecycle ?? 'active',
      endedAt: api.endedAt ?? null,
      changedAt: api.changedAt ?? null,
      note: api.note ?? null,
      source: api.source ?? null,
      health: health(api, main, mainState),
      depthLabel: depthLabel(main, mainState),
      status: mainState?.status ?? null,
      ms: mainState?.ms ?? null,
      // 종료된 API는 가동률을 내지 않는다. 종료 안내 응답이 돌아오는 것을 "가동 중"으로 보이게 하지 않는다.
      uptime: total && api.lifecycle !== 'ended' ? (ok / total) * 100 : null,
      docModified: docState?.extract?.[0] ?? null,
      alarm: mainState?.alarm ?? null,
      apiError: mainState?.apiError ?? null,
      checkedAt: mainState?.checkedAt ?? null,
    };
  });
}

function health(api, probe, st) {
  if (api.lifecycle === 'ended') return 'ended';
  if (!st) return 'unknown';
  if (st.skipped) return 'nokey';
  if (st.down) return 'down';
  if (st.error) return 'unknown'; // 한 번 실패한 상태. 다음 점검에서 판정한다.
  if (st.status >= 500) return 'error';
  if (st.alarm) return 'ended';
  if (st.apiError) return 'denied';
  if (probe.kind === 'api' && probe.requireKey && st.status < 400) return 'ok';
  if (probe.kind === 'api' && probe.depth === 'full' && st.status < 400) return 'ok';
  // 문서 페이지만 본 것은 API가 데이터를 주는지 모른다. "정상"(실제 데이터)과 섞지 않는다.
  if (probe.kind === 'page' && st.status < 400) return 'doc';
  return 'gateway';
}

function depthLabel(probe, st) {
  if (!probe) return '–';
  if (probe.kind === 'page') return '문서만 확인';
  if (st?.skipped) return '키 없음 (호출 안 함)';
  if (st?.error) return '확인 못 함';
  if (st?.apiError) return '접속만 확인';
  if (probe.depth === 'full') return '실제 데이터';
  // 키가 필요한 프로브에 키를 넣어 2xx를 받았다면 실제 데이터까지 본 것이다.
  if (st?.keyed && /\$\{/.test(probe.url + JSON.stringify(probe.headers ?? {})) && st.status < 400) return '실제 데이터';
  return '접속만 확인';
}

/** 이벤트를 사람이 읽는 한 문장으로 바꾼다. */
export function describeEvent(ev) {
  const d = ev.detail ?? {};
  switch (ev.kind) {
    case 'down':
      return `응답이 없습니다 (${d.error})`;
    case 'recovered':
      return `다시 응답합니다 (HTTP ${d.status})`;
    case 'status':
      return `HTTP 상태가 ${d.from}에서 ${d.to}(으)로 바뀌었습니다`;
    case 'schema': {
      const parts = [];
      if (d.added?.length) parts.push(`추가된 필드 ${list(d.added)}`);
      if (d.removed?.length) parts.push(`사라진 필드 ${list(d.removed)}`);
      if (d.changed?.length) parts.push(`타입이 바뀐 필드 ${list(d.changed.map((c) => `${c.path} (${c.from}→${c.to})`))}`);
      return `응답 구조 변경: ${parts.join(', ')}`;
    }
    case 'page':
      return `문서 수정일이 ${d.from?.[0] ?? '없음'}에서 ${d.to?.[0] ?? '없음'}(으)로 바뀌었습니다`;
    case 'apierror':
      return `오류 응답이 돌아옵니다 (${d.reason})`;
    case 'apiok':
      return `다시 정상 응답이 돌아옵니다 (HTTP ${d.status})`;
    case 'alarm':
      return `응답에 종료 문구가 나타났습니다: "${d.text}"`;
    default:
      return ev.kind;
  }
}

function list(items, max = 4) {
  const shown = items.slice(0, max).join(', ');
  return items.length > max ? `${shown} 외 ${items.length - max}개` : shown;
}

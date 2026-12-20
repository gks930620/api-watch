import { mergeShape } from './fingerprint.js';

export const DOWN_AFTER = 2; // 연속 실패가 이 횟수에 닿으면 "응답 없음" 이벤트를 낸다

/**
 * 프로브 하나의 이전 상태(prev)와 이번 결과(result)로 다음 상태와 이벤트를 만든다.
 * 파일이나 네트워크를 건드리지 않는다.
 *
 * 이벤트 종류
 * - down / recovered: 연속으로 응답을 못 받음 / 다시 받음
 * - status: HTTP 상태 코드가 바뀜 (같은 새 코드가 두 번 연속)
 * - schema: 응답 구조에 필드가 생기거나 사라지거나 타입이 바뀜
 * - page: 문서 페이지에서 뽑은 값(수정일 등)이 바뀜
 * - alarm: 본문에 서비스 종료 문구가 새로 나타남
 * - apierror / apiok: 키를 넣어 호출했는데 오류 응답이 두 번 연속 옴 / 다시 정상 응답이 옴
 *
 * 키가 없어 건너뛴 결과(skipped)는 이전 상태를 그대로 두고 표시만 남긴다. 이벤트를 내지 않는다.
 */
export function evaluate(prev, result, now) {
  const events = [];
  const state = prev
    ? { ...prev, shapes: { ...prev.shapes } }
    : { firstSeen: new Date(now).toISOString(), failures: 0, down: false, shapes: {} };
  if (result.skipped) {
    state.skipped = result.skipped;
    state.keyed = false;
    return { state, events };
  }
  delete state.skipped;
  state.checkedAt = new Date(now).toISOString();
  state.ms = result.ms;
  state.keyed = result.keyed;

  if (result.error) {
    state.failures = (state.failures ?? 0) + 1;
    state.error = result.error;
    if (state.failures >= DOWN_AFTER && !state.down) {
      state.down = true;
      events.push({ kind: 'down', detail: { error: result.error } });
    }
    return { state, events };
  }

  if (state.down) events.push({ kind: 'recovered', detail: { status: result.status } });
  state.failures = 0;
  state.down = false;
  delete state.error;

  // 상태 코드 변경은 같은 새 코드를 두 번 연속 봤을 때만 알린다. 한 번 튄 것(새벽 점검 시간의 503 등)은 넘어간다.
  // status는 화면에 보여 줄 최근 값, stableStatus는 이벤트 판정의 기준 값이다.
  const stable = state.stableStatus ?? state.status;
  if (stable === undefined || stable === result.status) {
    state.stableStatus = result.status;
    delete state.pendingStatus;
  } else if (state.pendingStatus === result.status) {
    events.push({ kind: 'status', detail: { from: stable, to: result.status } });
    state.stableStatus = result.status;
    delete state.pendingStatus;
  } else {
    state.stableStatus = stable;
    state.pendingStatus = result.status;
  }
  state.status = result.status;
  state.format = result.format;

  // 구조는 상태 코드별로 따로 누적한다. 정상 응답과 오류 응답은 모양이 전혀 다르다.
  if (result.shape) {
    const slot = String(result.status);
    const { next, diff, changed } = mergeShape(state.shapes[slot], result.shape, now);
    state.shapes[slot] = next;
    if (changed) events.push({ kind: 'schema', detail: { status: result.status, ...diff } });
  }

  if (result.extract) {
    const changed = state.extract !== undefined && JSON.stringify(state.extract) !== JSON.stringify(result.extract);
    if (changed) events.push({ kind: 'page', detail: { from: state.extract, to: result.extract } });
    state.extract = result.extract;
  }

  // 오류 응답도 두 번 연속일 때만 알리고, 알린 적이 있을 때만 복구를 알린다.
  // apiError는 바로 적어 두므로 화면에는 첫 번째부터 "오류 응답"으로 보인다.
  if (result.apiError) {
    // 예전 기록에는 횟수가 없다. 그때는 오류가 시작되자마자 알렸으므로 이미 알린 것으로 본다.
    if (state.apiError && state.apiErrorCount === undefined) state.apiErrorReported = true;
    state.apiErrorCount = (state.apiErrorCount ?? 0) + 1;
    if (state.apiErrorCount >= DOWN_AFTER && !state.apiErrorReported) {
      state.apiErrorReported = true;
      events.push({ kind: 'apierror', detail: { reason: result.apiError } });
    }
    state.apiError = result.apiError;
  } else {
    const reported = state.apiErrorReported || (state.apiError && state.apiErrorCount === undefined);
    if (reported) events.push({ kind: 'apiok', detail: { status: result.status } });
    delete state.apiError;
    delete state.apiErrorCount;
    delete state.apiErrorReported;
  }

  if (result.alarm && !state.alarm) events.push({ kind: 'alarm', detail: { text: result.alarm } });
  if (result.alarm) state.alarm = result.alarm;
  else delete state.alarm;

  return { state, events };
}

// "활용 예": 저장해 둔 응답으로 그린 작은 화면. 빌드할 때 HTML로 만들어 넣는다(방문자가 원본을 부르지 않는다).

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 포털 응답에서 목록을 꺼낸다. 1건이면 객체, 0건이면 "" 또는 {} 인 것을 모두 배열로 만든다. */
export function itemsOf(json) {
  const body = json?.response?.body ?? json?.body;
  const items = body?.items;
  if (!items || typeof items !== 'object') return [];
  if (Array.isArray(items)) return items;
  const item = items.item;
  if (item == null) return [];
  return Array.isArray(item) ? item : [item];
}

const won = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '—' : `${Number(n).toLocaleString('ko-KR')}원`);
const ymd = (s) => { const t = String(s ?? ''); return t.length >= 8 ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : t; };
const ymdhm = (s) => { const t = String(s ?? ''); if (t.length < 12) return ymd(t); if (Number(t.slice(0, 4)) >= 2900) return '일정 미정'; return `${ymd(t)} ${t.slice(8, 10)}:${t.slice(10, 12)}`; };

function holidayCalendar(json) {
  const items = itemsOf(json).filter((i) => i.isHoliday === 'Y');
  if (!items.length) return null;
  const byDate = new Map();
  for (const i of items) {
    const k = String(i.locdate);
    byDate.set(k, byDate.has(k) ? `${byDate.get(k)}, ${i.dateName}` : i.dateName);
  }
  const year = Number(String(items[0].locdate).slice(0, 4));
  const months = [];
  for (let m = 0; m < 12; m++) {
    const first = new Date(Date.UTC(year, m, 1)).getUTCDay();
    const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    const cells = Array(first).fill('<td></td>');
    for (let d = 1; d <= days; d++) {
      const key = `${year}${String(m + 1).padStart(2, '0')}${String(d).padStart(2, '0')}`;
      const dow = (first + d - 1) % 7;
      const name = byDate.get(key);
      const cls = [name ? 'hol' : '', dow === 0 ? 'sun' : '', dow === 6 ? 'sat' : ''].filter(Boolean).join(' ');
      cells.push(`<td${cls ? ` class="${cls}"` : ''}${name ? ` title="${esc(name)}"` : ''}>${name ? `<b>${d}</b>` : d}</td>`);
    }
    while (cells.length % 7) cells.push('<td></td>');
    const rows = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(`<tr>${cells.slice(i, i + 7).join('')}</tr>`);
    const names = [...byDate].filter(([k]) => k.slice(4, 6) === String(m + 1).padStart(2, '0')).map(([k, n]) => `<li><span class="num">${Number(k.slice(6))}일</span> ${esc(n)}</li>`).join('');
    months.push(`<div class="cal"><table><caption>${m + 1}월</caption><thead><tr><th class="sun">일</th><th>월</th><th>화</th><th>수</th><th>목</th><th>금</th><th class="sat">토</th></tr></thead><tbody>${rows.join('')}</tbody></table>${names ? `<ul class="cal-names">${names}</ul>` : ''}</div>`);
  }
  return `<p class="demo-note">${year}년 공휴일 ${byDate.size}일. 색칠된 날이 응답에 들어 있는 날이다.</p><div class="cal-grid">${months.join('')}</div>`;
}

const SKY = { 1: '맑음', 3: '구름많음', 4: '흐림' };
const PTY = { 0: '없음', 1: '비', 2: '비/눈', 3: '눈', 4: '소나기' };

function forecastTable(json) {
  const items = itemsOf(json);
  if (!items.length) return null;
  const rows = new Map();
  for (const i of items) {
    const k = `${i.fcstDate}${i.fcstTime}`;
    if (!rows.has(k)) rows.set(k, { date: i.fcstDate, time: i.fcstTime });
    rows.get(k)[i.category] = i.fcstValue;
  }
  const first = items[0];
  const body = [...rows.values()].map((r) => `<tr><td>${esc(ymd(r.date).slice(5))} ${esc(String(r.time).slice(0, 2))}시</td><td class="num">${esc(r.TMP ?? '—')}℃</td><td>${esc(SKY[r.SKY] ?? r.SKY ?? '—')}</td><td>${esc(PTY[r.PTY] ?? r.PTY ?? '—')}</td><td class="num"><span class="bar" style="--w:${Math.max(0, Math.min(100, Number(r.POP) || 0))}%"></span>${esc(r.POP ?? '—')}%</td><td>${esc(r.PCP ?? '—')}</td><td class="num">${esc(r.REH ?? '—')}%</td><td class="num">${esc(r.WSD ?? '—')}m/s</td></tr>`).join('');
  return `<p class="demo-note">격자 (${esc(first.nx)}, ${esc(first.ny)}), ${esc(ymd(first.baseDate))} ${esc(String(first.baseTime).slice(0, 2))}시 발표. category별로 한 줄씩 온 것을 시각별로 묶어 가로로 폈다.</p><div class="table-wrap"><table class="data"><thead><tr><th>시각</th><th>기온</th><th>하늘</th><th>강수 형태</th><th>강수 확률</th><th>강수량</th><th>습도</th><th>풍속</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function petCards(json) {
  const items = itemsOf(json);
  if (!items.length) return null;
  const sex = { M: '수컷', F: '암컷', Q: '성별 미상' };
  const cards = items.map((i) => `<article class="pet"><h4>${esc(i.kindFullNm ?? i.kindNm)}</h4><p class="pet-tags"><span>${esc(sex[i.sexCd] ?? i.sexCd)}</span><span>${esc(i.age)}</span><span>${esc(i.weight)}</span><span>${esc(i.colorCd)}</span></p><dl><dt>발견</dt><dd>${esc(ymd(i.happenDt))} · ${esc(i.happenPlace)}</dd><dt>공고</dt><dd>${esc(ymd(i.noticeSdt))} ~ ${esc(ymd(i.noticeEdt))} <span class="chip">${esc(i.processState)}</span></dd><dt>보호</dt><dd>${esc(i.careNm)} (${esc(i.orgNm)})</dd><dt>특징</dt><dd>${esc(i.specialMark)}</dd></dl></article>`).join('');
  return `<p class="demo-note">사진(popfile1)은 원본 서버 주소라 여기서는 싣지 않았다.</p><div class="pet-grid">${cards}</div>`;
}

function businessStatus(json) {
  const data = Array.isArray(json?.data) ? json.data : [];
  if (!data.length) return null;
  const cards = data.map((b) => {
    const no = String(b.b_no ?? '');
    const pretty = no.length === 10 ? `${no.slice(0, 3)}-${no.slice(3, 5)}-${no.slice(5)}` : no;
    const registered = Boolean(b.b_stt);
    const tone = b.b_stt_cd === '01' ? 'ok' : registered ? 'warn' : 'muted';
    return `<article class="biz"><p class="biz-no">${esc(pretty)}</p><p><span class="chip ${tone}">${esc(registered ? b.b_stt : '등록되지 않은 번호')}</span></p><dl><dt>과세 유형</dt><dd>${esc(registered ? b.tax_type : '—')}</dd><dt>폐업일</dt><dd>${esc(b.end_dt ? ymd(b.end_dt) : '—')}</dd></dl></article>`;
  }).join('');
  return `<p class="demo-note">거래처 번호를 넣으면 계속·휴업·폐업을 바로 보여 주는 화면.</p><div class="pet-grid">${cards}</div>`;
}

function auctionTable(json) {
  const items = itemsOf(json);
  if (!items.length) return null;
  const body = items.map((i) => {
    const low = Number(i.lowstBidPrcIndctCont);
    const ap = Number(i.apslEvlAmt);
    const ratio = i.apslEvlAmt != null && ap > 0 && !Number.isNaN(low) ? Math.round((low / ap) * 1000) / 10 : null;
    return `<tr><td>${esc(i.onbidCltrNm)}<br><small>${esc(i.cltrUsgSclsCtgrNm)} · ${esc(i.prptDivNm)} · ${esc(i.pbctNsq)}회차</small></td><td class="num">${won(i.apslEvlAmt)}</td><td class="num">${won(i.lowstBidPrcIndctCont)}</td><td class="num">${ratio == null ? '—' : `<span class="bar" style="--w:${Math.min(100, ratio)}%"></span>${ratio}%`}</td><td class="num">${esc(i.usbdNft ?? '—')}</td><td>${esc(ymdhm(i.cltrBidBgngDt))}<br>~ ${esc(ymdhm(i.cltrBidEndDt))}</td></tr>`;
  }).join('');
  return `<p class="demo-note">감정가 대비 비율은 응답의 비율 필드가 null이라 최저입찰가 ÷ 감정가로 직접 계산했다.</p><div class="table-wrap"><table class="data"><thead><tr><th>물건</th><th>감정가</th><th>최저입찰가</th><th>감정가 대비</th><th>유찰</th><th>입찰 기간</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

/** 만원 단위 글자("128,990") → "12억 8,990만 원". 못 읽으면 —. */
export function manwon(s) {
  const n = Number(String(s ?? '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(n) || String(s ?? '').trim() === '') return '—';
  const eok = Math.floor(n / 10000);
  const rest = n % 10000;
  return [eok ? `${eok.toLocaleString('ko-KR')}억` : '', rest ? `${rest.toLocaleString('ko-KR')}만` : ''].filter(Boolean).join(' ') + ' 원';
}

function tradeTable(json) {
  const items = itemsOf(json);
  if (!items.length) return null;
  const blank = (v) => String(v ?? '').trim() === '';
  const two = (n) => String(n).padStart(2, '0');
  const body = items.map((i) => {
    const canceled = !blank(i.cdealType);
    const area = Number(i.excluUseAr);
    return `<tr><td>${esc(i.aptNm)}<br><small>${esc(i.umdNm)} ${esc(i.jibun)} · ${esc(i.buildYear)}년 건축</small></td><td class="num">${Number.isFinite(area) ? `${Math.round(area * 100) / 100}㎡` : '—'}</td><td class="num">${esc(i.floor)}층</td><td>${esc(i.dealYear)}-${esc(two(i.dealMonth))}-${esc(two(i.dealDay))}</td><td class="num">${esc(manwon(i.dealAmount))}</td><td>${esc(blank(i.dealingGbn) ? '—' : i.dealingGbn)}</td><td>${canceled ? `<span class="chip err">해제 ${esc(String(i.cdealDay).trim())}</span>` : '<span class="chip ok">유지</span>'}</td></tr>`;
  }).join('');
  return `<p class="demo-note">거래금액은 "128,990"처럼 만원 단위 글자로 온 것을 억·만으로 바꿨다. 해제된 계약(cdealType "O")은 따로 표시했다.</p><div class="table-wrap"><table class="data"><thead><tr><th>단지</th><th>전용면적</th><th>층</th><th>계약일</th><th>거래금액</th><th>거래 유형</th><th>계약</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

/** 표준 모양이 아니어도 목록을 꺼낸다: items.item 이 없으면 가장 긴 객체 배열을 찾는다. */
export function listOf(json) {
  const std = itemsOf(json);
  if (std.length) return std;
  let best = [];
  const walk = (v, depth) => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      if (v.length && v.every((x) => x && typeof x === 'object' && !Array.isArray(x)) && v.length > best.length) best = v;
      v.forEach((x) => walk(x, depth + 1));
      return;
    }
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(json, 0);
  if (best.length) return best;
  // 목록이 아니라 객체 하나로 오는 상세 조회: 글자·숫자 필드가 3개 이상인 가장 깊은 객체 하나(header 는 뺀다)
  let one = null;
  const find = (v, depth, key) => {
    if (depth > 6 || !v || typeof v !== 'object' || Array.isArray(v) || /^(header|cmmMsgHeader)$/i.test(key)) return;
    const scalars = Object.values(v).filter((x) => x === null || typeof x !== 'object').length;
    if (scalars >= 3 && !('resultCode' in v)) one = v;
    for (const [k, x] of Object.entries(v)) find(x, depth + 1, k);
  };
  find(json, 0, '');
  return one ? [one] : [];
}

/** 자동 페이지의 활용 예: 응답의 목록을 표로 편다(앞 5줄, 글자·숫자 필드 앞 8개). */
function autoTable(json) {
  const items = listOf(json).slice(0, 5);
  if (!items.length) return null;
  const cols = [];
  for (const it of items) for (const [k, v] of Object.entries(it)) if (!cols.includes(k) && (v === null || typeof v !== 'object')) cols.push(k);
  const shown = cols.slice(0, 8);
  if (!shown.length) return null;
  const cell = (v) => { const s = v == null ? '' : String(v); return esc(s.length > 60 ? `${s.slice(0, 60)}…` : s); };
  const body = items.map((it) => `<tr>${shown.map((c) => `<td>${cell(it[c])}</td>`).join('')}</tr>`).join('');
  return `<p class="demo-note">받은 응답의 목록 ${items.length}줄을 표로 폈다${cols.length > shown.length ? `(필드 ${cols.length}개 중 앞 ${shown.length}개)` : ''}. 값은 받은 그대로다.</p><div class="table-wrap"><table class="data"><thead><tr>${shown.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const RENDERERS = {
  'auto-table': autoTable,
  'trade-table': tradeTable,
  'holiday-calendar': holidayCalendar,
  'forecast-table': forecastTable,
  'pet-cards': petCards,
  'business-status': businessStatus,
  'auction-table': auctionTable,
};

/** 저장된 응답 본문(글자)으로 활용 예 HTML을 만든다. 만들 수 없으면 null. */
/** XML 응답에서 <item>(또는 <row>) 묶음을 꺼내 { 태그: 글자 } 목록으로 만든다. 자동 페이지의 표에만 쓴다. */
export function xmlItems(text) {
  const s = String(text ?? '');
  for (const tag of ['item', 'row', 'list']) {
    const blocks = [...s.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1]);
    const items = blocks.map((b) => Object.fromEntries([...b.matchAll(/<([A-Za-z_][\w.-]*)>([^<]*)<\/\1>/g)].map((m) => [m[1], m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')])))
      .filter((o) => Object.keys(o).length);
    if (items.length) return items;
  }
  return [];
}

export function renderDemo(type, bodyText) {
  let json;
  try { json = JSON.parse(bodyText); } catch {
    // 자동 페이지 표는 XML 응답도 편다.
    if (type === 'auto-table' && String(bodyText ?? '').trimStart().startsWith('<')) {
      const items = xmlItems(bodyText);
      return items.length ? autoTable({ items }) : null;
    }
    return null;
  }
  const fn = RENDERERS[type];
  return fn ? fn(json) : null;
}

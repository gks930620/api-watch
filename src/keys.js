// 키가 나타날 수 있는 모양과, 키가 들어가는 변수 이름. 응답 모음(src/scrub.js)과 감시(src/watch/redact.js)가 같이 쓴다.
// Java 라이브러리의 Redactor 도 같은 이름을 가린다(언어가 달라 코드는 따로 있다). 여기를 고치면 그쪽도 고친다.

/** 이보다 짧은 값은 평범한 글자와 겹칠 수 있어 값으로는 지우지 않는다. */
export const MIN_SECRET_LENGTH = 8;

/** 키가 들어가는 질의 변수 이름(정규식 조각). 대소문자를 가리지 않고 쓴다. */
export const KEY_PARAM_NAMES = 'service_?key|confmKey|authkey|crtfc_key|api_?key|ttbkey';

const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
// encodeURIComponent가 남겨 두는 !'()* 까지 인코딩한다.
const strictEncode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const lowerHex = (s) => s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());

/**
 * 키 하나가 나타날 수 있는 모든 모양. 긴 것부터.
 * 원문, 디코딩, URL 인코딩 한 번·두 번, 엄격 인코딩, 소문자 %xx, 폼에서 '+'가 공백이 된 것, JSON의 \/ , XML·HTML의 &amp;
 */
export function secretForms(value) {
  if (!value) return [];
  const out = new Set();
  for (const base of new Set([value, safeDecode(value), safeDecode(safeDecode(value))])) {
    const once = [encodeURIComponent(base), strictEncode(base)];
    for (const form of [base, ...once, ...once.map((s) => encodeURIComponent(s))]) { out.add(form); out.add(lowerHex(form)); }
    if (base.includes('+')) out.add(base.replaceAll('+', ' '));
    out.add(base.replace(/\//g, '\\/'));
    out.add(base.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  }
  return [...out].filter((s) => s.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length);
}

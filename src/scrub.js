// 키와 개인정보를 지우는 곳. 저장(data/)과 화면(site/)에 나가는 모든 글자는 여기를 거친다.

import { secretForms, KEY_PARAM_NAMES } from './keys.js';

export const MASK = '***';
export const PRIVATE_MASK = '(가림)';

/** 키 하나가 가질 수 있는 모든 꼴(src/keys.js). */
export const keyVariants = secretForms;

// serviceKey=값, service_key=값, confmKey=값 → 이름=***
const QUERY_KEY = new RegExp(`((?:${KEY_PARAM_NAMES})\\s*=\\s*)(?!\\*\\*\\*)[^&\\s"'<>\\\\)]+`, 'gi');
// "serviceKey": "값"
const JSON_KEY = new RegExp(`("(?:${KEY_PARAM_NAMES})"\\s*:\\s*")(?!\\*\\*\\*)[^"]*(")`, 'gi');
// 헤더 꼴: X-Service-Key: 값, Authorization: Infuser 값
const HEADER_KEY = /((?:X-Service-Key|Authorization)\s*:\s*(?:Infuser\s+)?)(?!\*\*\*)[^\s"'<>]+/gi;

/** 글자에서 키를 지운다. keys에는 실제 키(들)를 넘긴다. 키를 몰라도 serviceKey=... 꼴은 지운다. */
export function scrubKey(text, keys = []) {
  if (text == null) return text;
  let s = String(text);
  for (const key of [].concat(keys)) {
    for (const v of keyVariants(key)) s = s.split(v).join(MASK);
  }
  return s.replace(QUERY_KEY, `$1${MASK}`).replace(JSON_KEY, `$1${MASK}$2`).replace(HEADER_KEY, `$1${MASK}`);
}

// 앞뒤가 숫자가 아닐 때만 휴대전화 번호로 본다. 법인등록번호(1101113892240) 같은 긴 숫자 안쪽을 가리지 않게 한다.
const MOBILE = /(?<!\d)01[016789][-. )]?\d{3,4}[-. ]?\d{4}(?!\d)/g;

/**
 * 응답 본문에서 개인정보일 수 있는 필드 값을 가린다. JSON과 XML 모두 글자 치환으로 처리해
 * 나머지 원문(공백, 필드 순서, 숫자 표기)은 그대로 둔다.
 * fields: 값을 가릴 필드 이름. 휴대전화 번호 꼴은 어느 필드에 있든 가린다.
 *   "이름"   : 값을 통째로 "(가림)"으로 바꾼다.
 *   "이름:N" : 앞의 낱말 N개(빈칸으로 나눈 것)만 남기고 뒤를 "(이하 가림)"으로 바꾼다.
 *              주소를 시·구·동까지만 남길 때 쓴다(온비드 물건 이름 "서울특별시 마포구 성산동 27 ○○ 제1층 제101호").
 */
export function maskPrivate(text, fields = []) {
  if (text == null) return text;
  let s = String(text);
  for (const f of fields) {
    const [rawName, keepRaw] = String(f).split(':');
    const keep = keepRaw == null ? 0 : Number(keepRaw);
    const name = rawName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const masked = (v) => {
      if (!keep) return PRIVATE_MASK;
      const words = v.trim().split(/\s+/);
      return words.length <= keep ? v : `${words.slice(0, keep).join(' ')} ${PARTIAL_MASK}`;
    };
    s = s.replace(new RegExp(`("${name}"\\s*:\\s*)"((?:[^"\\\\]|\\\\.)*)"`, 'g'), (_, p, v) => `${p}"${masked(v)}"`);
    s = s.replace(new RegExp(`(<${name}>)([^<]*)(</${name}>)`, 'g'), (_, a, v, b) => `${a}${masked(v)}${b}`);
    // 따옴표 없는 숫자 값. 숫자는 일부만 남길 수 없으니 통째로 가린다.
    s = s.replace(new RegExp(`("${name}"\\s*:\\s*)-?\\d[\\d.eE+-]*`, 'g'), (_, p) => `${p}"${PRIVATE_MASK}"`);
    // <col name="이름">값</col> 꼴(odcloud형 XML)
    s = s.replace(new RegExp(`(<(\\w+) name="${name}"[^>]*>)([^<]+)(</\\2>)`, 'g'), (_, a, t, v, b) => `${a}${masked(v)}${b}`);
    // <이름><![CDATA[값]]> </이름> 꼴. CDATA 껍데기는 두고 값만 가린다.
    s = s.replace(new RegExp(`(<${name}>\\s*<!\\[CDATA\\[)([\\s\\S]*?)(\\]\\]>\\s*</${name}>)`, 'g'), (_, a, v, b) => `${a}${v.trim() ? masked(v) : v}${b}`);
  }
  return s.replace(MOBILE, '010-****-****');
}

export const PARTIAL_MASK = '(이하 가림)';

/** 저장·게시 전에 남아 있으면 안 되는 것을 찾는다. 문제 목록을 돌려준다(없으면 빈 배열). */
export function findLeaks(text, keys = []) {
  const problems = [];
  const s = String(text ?? '');
  for (const key of [].concat(keys)) {
    for (const v of keyVariants(key)) {
      if (s.includes(v)) { problems.push('실제 키 값이 들어 있음'); break; }
    }
  }
  const q = s.match(new RegExp(`(?<![A-Za-z])(?:${KEY_PARAM_NAMES})\\s*=\\s*(?!\\*\\*\\*)(?!["'$]|\\s|&|$)[^&\\s"'<>]{1,12}`, 'i'));
  if (q) problems.push(`가리지 않은 키 자리: ${q[0].replace(/=.*/, '=…')}`);
  const j = s.match(new RegExp(`"(?:${KEY_PARAM_NAMES})"\\s*:\\s*"(?!\\*\\*\\*)[^"]+"`, 'i'));
  if (j) problems.push('가리지 않은 키 필드(JSON)');
  return problems;
}

/** 실제 키 값(모든 꼴)만 지운다. serviceKey= 꼴 치환은 하지 않으므로 코드가 든 HTML에 써도 된다. */
export function scrubKeyValues(text, keys = []) {
  let s = String(text ?? '');
  for (const key of [].concat(keys)) {
    for (const v of keyVariants(key)) s = s.split(v).join(MASK);
  }
  return s;
}

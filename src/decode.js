// 응답 본문을 글자로 바꾼다. res.text()는 Content-Type을 보지 않고 늘 UTF-8로 읽어서 EUC-KR 응답의 한글이 깨진다.

/** Content-Type이나 XML 선언에 적힌 글자 집합 이름. 없으면 null */
export function declaredCharset(bytes, contentType) {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  return /^\s*<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1].toLowerCase() ?? null;
}

/**
 * UTF-8로 온전히 읽히면 UTF-8이다(EUC-KR이라고 적어 놓고 UTF-8로 주는 서버가 있어도 맞다).
 * 아니면 적힌 글자 집합으로 읽는다. 적힌 것이 없거나 UTF-8이라고 잘못 적혀 있으면, EUC-KR로 온전히 읽힐 때만 EUC-KR로 본다.
 */
export function decodeBody(buffer, contentType) {
  const bytes = new Uint8Array(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* UTF-8이 아니다 */ }
  const name = declaredCharset(bytes, contentType);
  if (name && !/^utf-?8$/.test(name)) {
    try { return new TextDecoder(name).decode(bytes); } catch { /* 모르는 이름 */ }
  }
  try { return new TextDecoder('euc-kr', { fatal: true }).decode(bytes); } catch { /* EUC-KR도 아니다 */ }
  return new TextDecoder().decode(bytes);
}

/** fetch 응답의 본문을 글자로 읽는다. */
export async function readText(res) {
  return decodeBody(await res.arrayBuffer(), res.headers.get('content-type'));
}

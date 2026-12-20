// 키가 data/, site/, 로그에 남지 않게 지우고, 남았는지 검사한다. 파일이나 네트워크를 건드리지 않는다.

const MASK = '***';
const MIN_SECRET_LENGTH = 8; // 이보다 짧은 값은 평범한 글자와 겹칠 수 있어 값으로는 지우지 않는다
const KEY_PARAMS = 'serviceKey|service_key|authkey|crtfc_key|api_key|apiKey|ttbkey|confmKey';
const PARAM_VALUE = new RegExp(`\\b(${KEY_PARAMS})=([^&\\s"'<>\\\\]+)`, 'gi');

const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
// encodeURIComponent가 남겨 두는 !'()* 까지 인코딩한다.
const strictEncode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const lowerHex = (s) => s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());

/** 키 값 하나가 나타날 수 있는 모든 모양(원문, 디코딩, URL 인코딩, 엄격 인코딩, 이중 인코딩, 소문자 %xx)을 만든다. */
export function variants(value) {
  const out = new Set();
  if (!value) return [];
  const bases = new Set([value, safeDecode(value), safeDecode(safeDecode(value))]);
  for (const base of bases) {
    const once = [encodeURIComponent(base), strictEncode(base)];
    const twice = once.map((s) => encodeURIComponent(s));
    for (const form of [base, ...once, ...twice]) {
      out.add(form);
      out.add(lowerHex(form));
    }
    // 폼 인코딩에서는 '+'가 공백으로 바뀌어 보일 수 있다.
    if (base.includes('+')) out.add(base.replaceAll('+', ' '));
  }
  return [...out].filter((s) => s.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length);
}

/** 등록부가 `${이름}`으로 참조하는 환경 변수 이름을 모은다. */
export function referencedNames(apis) {
  const names = new Set();
  for (const m of JSON.stringify(apis ?? []).matchAll(/\$\{([A-Z0-9_]+)\}/g)) names.add(m[1]);
  return [...names];
}

/** 등록부가 참조하는 환경 변수 가운데 값이 있는 것(= 숨겨야 할 값)을 모은다. */
export function secretsFromEnv(apis, env = process.env) {
  return referencedNames(apis)
    .map((name) => env[name])
    .filter((v) => typeof v === 'string' && v.length > 0);
}

/**
 * 문자열에서 키를 지우는 함수를 만든다.
 * 1) 알려진 키 값의 모든 변형을 ***로 바꾸고 2) serviceKey= 같은 질의 값도 ***로 바꾼다.
 */
export function makeScrubber(secrets = []) {
  const forms = [...new Set(secrets.flatMap(variants))].sort((a, b) => b.length - a.length);
  return (input) => {
    if (typeof input !== 'string' || input === '') return input;
    let text = input;
    for (const form of forms) text = text.split(form).join(MASK);
    return text.replace(PARAM_VALUE, (_, name) => `${name}=${MASK}`);
  };
}

const UNMASKED_PARAM = new RegExp(`\\b(${KEY_PARAMS})=(?!\\*\\*\\*)[^&\\s"'<>\\\\]`, 'gi');
// 공공데이터포털 키의 두 가지 모양: 64자리 16진수, 80자 이상 Base64(그대로이거나 URL 인코딩된 것).
const KEY_LIKE = [
  /(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/g,
  /(?:[A-Za-z0-9+\/]|%2[BbFf]|%252[BbFf]){80,}(?:={1,2}|(?:%3[Dd]|%253[Dd]){1,2})?/g,
];

/**
 * 글 안에 키로 보이는 것이 남아 있는지 찾는다. 찾은 것의 종류와 위치만 돌려주고 값 자체는 돌려주지 않는다.
 * secrets를 주면 그 값의 모든 변형도 찾는다.
 */
export function findLeaks(text, secrets = []) {
  const found = [];
  for (const m of text.matchAll(UNMASKED_PARAM)) found.push({ type: `${m[1]}= 뒤에 값이 그대로 있음`, index: m.index });
  for (const re of KEY_LIKE) for (const m of text.matchAll(re)) found.push({ type: `키처럼 보이는 ${m[0].length}자 문자열`, index: m.index });
  for (const form of new Set(secrets.flatMap(variants))) {
    const at = text.indexOf(form);
    if (at !== -1) found.push({ type: '환경 변수에 있는 키 값', index: at });
  }
  return found;
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { variants, makeScrubber, findLeaks, secretsFromEnv, referencedNames } from '../../src/watch/redact.js';

// 진짜 키가 아니다. 포털 키와 같은 모양(Base64 88자, +와 /와 = 포함)으로 지어낸 값이다.
const FAKE = 'Fake' + 'A1b2C3d4+E5f6/G7h8'.repeat(4) + 'Zz9+/Yx==';
const ENCODED = encodeURIComponent(FAKE);
const DOUBLE = encodeURIComponent(ENCODED);

test('variants: 원문, 인코딩, 이중 인코딩, 소문자 %xx를 모두 만든다', () => {
  const v = variants(FAKE);
  for (const form of [FAKE, ENCODED, DOUBLE, ENCODED.replace(/%2B/g, '%2b').replace(/%2F/g, '%2f').replace(/%3D/g, '%3d')]) {
    assert.ok(v.includes(form), form.slice(0, 12));
  }
  // 인코딩된 키가 환경 변수에 들어 있어도 원문까지 지운다.
  assert.ok(variants(ENCODED).includes(FAKE));
  assert.deepEqual(variants('x'), []);
});

test('makeScrubber: 어떤 모양으로 섞여 있어도 키를 지운다', () => {
  const scrub = makeScrubber([FAKE]);
  for (const form of [FAKE, ENCODED, DOUBLE, ENCODED.toLowerCase() === ENCODED ? ENCODED : ENCODED.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())]) {
    const out = scrub(`fetch failed: https://apis.data.go.kr/x?serviceKey=${form}&pageNo=1 그리고 본문 "${form}"`);
    assert.equal(out.includes('Fake'), false);
    assert.match(out, /serviceKey=\*\*\*&pageNo=1/);
  }
});

test('makeScrubber: 값을 몰라도 serviceKey= 같은 질의 값은 가린다', () => {
  const scrub = makeScrubber([]);
  assert.equal(scrub('a?serviceKey=abc123&b=1'), 'a?serviceKey=***&b=1');
  assert.equal(scrub('a?ServiceKey=abc%2B1'), 'a?ServiceKey=***');
  assert.equal(scrub('x?authkey=zz&crtfc_key=yy&api_key=ww&ttbkey=vv'), 'x?authkey=***&crtfc_key=***&api_key=***&ttbkey=***');
  assert.equal(scrub('serviceKey=***'), 'serviceKey=***');
  assert.equal(scrub('pageNo=1&numOfRows=5'), 'pageNo=1&numOfRows=5');
});

test('findLeaks: 가리지 않은 serviceKey= 와 키처럼 보이는 값을 찾는다', () => {
  assert.equal(findLeaks('{"url":"https://x/?serviceKey=***&a=1","ms":12}').length, 0);
  assert.equal(findLeaks('주소 https://x/?serviceKey=abcd').length, 1);
  assert.ok(findLeaks(`본문 ${FAKE} 끝`).length >= 1);
  assert.ok(findLeaks(`본문 ${ENCODED} 끝`).length >= 1);
  assert.ok(findLeaks(`본문 ${DOUBLE} 끝`).length >= 1);
  assert.ok(findLeaks('k=' + '0123456789abcdef'.repeat(4)).length >= 1);
  // 값이 짧아 모양으로는 못 잡아도, 환경 변수에 있는 값이면 잡는다.
  assert.equal(findLeaks('token shortsecret123', ['shortsecret123']).length, 1);
  // 평범한 상태 기록은 걸리지 않는다.
  assert.equal(findLeaks('{"$.schoolInfo[].row[].ATPT_OFCDC_SC_CODE":"string","t":"2026-12-07T20:31:32.746Z"}').length, 0);
});

test('secretsFromEnv: 등록부가 참조하는 변수 가운데 값이 있는 것만 모은다', () => {
  const apis = [{ probes: [{ url: 'https://x/?k=${A_KEY}&d=${TODAY}', headers: { h: '${B_KEY}' } }] }];
  assert.deepEqual(referencedNames(apis).sort(), ['A_KEY', 'B_KEY', 'TODAY']);
  assert.deepEqual(secretsFromEnv(apis, { A_KEY: 'aaaaaaaaaa', OTHER: 'zzz' }), ['aaaaaaaaaa']);
});

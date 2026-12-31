import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBody, readText } from '../src/decode.js';
import { rawText } from '../src/build.js';

const EUC = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]); // EUC-KR "한글"
const xml = (enc, word) => Buffer.concat([Buffer.from(`<?xml version="1.0"${enc ? ` encoding="${enc}"` : ''}?><a>`), word, Buffer.from('</a>')]);

test('글자 집합: EUC-KR 응답을 Content-Type이나 XML 선언을 보고 읽는다', async () => {
  assert.match(decodeBody(xml('EUC-KR', EUC), 'text/xml;charset=EUC-KR'), /<a>한글<\/a>/);
  assert.match(decodeBody(xml('euc-kr', EUC), 'text/xml'), /<a>한글<\/a>/);
  assert.match(decodeBody(xml('', EUC), 'application/xml;charset="euc-kr"'), /<a>한글<\/a>/);
  assert.match(await readText(new Response(xml('EUC-KR', EUC), { headers: { 'content-type': 'text/xml;charset=EUC-KR' } })), /한글/);
});

test('글자 집합: 적힌 것이 실제와 달라도 한글이 깨지지 않는다', () => {
  assert.match(decodeBody(xml('EUC-KR', Buffer.from('한글')), 'text/xml;charset=EUC-KR'), /한글/, 'EUC-KR이라 적고 UTF-8로 줌');
  assert.match(decodeBody(xml('UTF-8', EUC), 'text/xml;charset=UTF-8'), /한글/, 'UTF-8이라 적고 EUC-KR로 줌');
  assert.match(decodeBody(xml('', EUC), 'text/xml;charset=no-such'), /한글/, '모르는 이름');
  assert.equal(decodeBody(Buffer.from('{"a":"한글"}'), null), '{"a":"한글"}');
  assert.equal(decodeBody(new Uint8Array(0), null), '');
});

test('원문 파일: UTF-8이 아니라고 적힌 XML에만 BOM을 붙인다', () => {
  assert.equal(rawText('<?xml version="1.0" encoding="EUC-KR"?><a/>').charCodeAt(0), 0xfeff);
  for (const s of ['<?xml version="1.0" encoding="UTF-8"?><a/>', '<a/>', '{"a":1}']) assert.equal(rawText(s), s);
});

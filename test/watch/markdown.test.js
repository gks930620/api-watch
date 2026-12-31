import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontMatter, render, inline } from '../../src/watch/markdown.js';

test('frontMatter: 머리말과 본문을 나눈다', () => {
  const { meta, body } = frontMatter('---\ntitle: 제목: 부제\ndate: 2026-12-11\n---\n# 본문\n');
  assert.deepEqual(meta, { title: '제목: 부제', date: '2026-12-11' });
  assert.equal(body, '# 본문\n');
  assert.deepEqual(frontMatter('그냥 글').meta, {});
});

test('inline: 링크, 굵게, 코드를 바꾸고 HTML은 글자로 남긴다', () => {
  assert.equal(inline('**굵게** [공지](https://example.com/a?b=1&c=2) `a<b`'), '<strong>굵게</strong> <a href="https://example.com/a?b=1&amp;c=2">공지</a> <code>a&lt;b</code>');
  assert.equal(inline('<script>'), '&lt;script&gt;');
  assert.equal(inline('[x](javascript:alert(1))').includes('<a'), false);
  assert.equal(inline('[상태판](../index.html#aladin)'), '<a href="../index.html#aladin">상태판</a>');
});

test('render: 제목, 문단, 목록, 표, 인용을 만든다', () => {
  const html = render('# 큰 제목\n\n첫 줄\n둘째 줄\n\n- 하나\n- 둘\n\n1. 가\n2. 나\n\n| 이름 | 날짜 |\n|---|---|\n| A | 2026-07-31 |\n\n> 인용\n');
  assert.match(html, /<h1 id="큰-제목">큰 제목<\/h1>/);
  assert.match(html, /<p>첫 줄 둘째 줄<\/p>/);
  assert.match(html, /<ul><li>하나<\/li><li>둘<\/li><\/ul>/);
  assert.match(html, /<ol><li>가<\/li><li>나<\/li><\/ol>/);
  assert.match(html, /<thead><tr><th>이름<\/th><th>날짜<\/th><\/tr><\/thead><tbody><tr><td>A<\/td><td>2026-07-31<\/td><\/tr><\/tbody>/);
  assert.match(html, /<blockquote>인용<\/blockquote>/);
});

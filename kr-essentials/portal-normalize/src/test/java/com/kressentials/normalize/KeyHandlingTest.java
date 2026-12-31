package com.kressentials.normalize;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** 서비스 키 이중 인코딩 방지와 키 가리기. 여기 나오는 키는 모두 지어낸 값이다. */
class KeyHandlingTest {

	static final String RAW = "ab+cd/ef==";
	static final String ENCODED = "ab%2Bcd%2Fef%3D%3D";

	@ParameterizedTest
	@ValueSource(strings = { RAW, ENCODED, "ab%252Bcd%252Fef%253D%253D", "ab%2bcd%2fef%3d%3d", "  ab+cd/ef==  " })
	void anyKeyFormIsEncodedExactlyOnce(String given) {
		assertEquals(ENCODED, ServiceKeys.encodeOnce(given));
		assertEquals(ENCODED, ServiceKeys.normalize(given));
		assertEquals(RAW, ServiceKeys.toRaw(given));
	}

	@Test
	void encodeOnceIsIdempotent() {
		assertEquals(ENCODED, ServiceKeys.encodeOnce(ServiceKeys.encodeOnce(ServiceKeys.encodeOnce(RAW))));
		assertEquals("", ServiceKeys.encodeOnce(null));
	}

	@Test
	void plusIsNotTurnedIntoSpace() {
		assertEquals("a+b c", ServiceKeys.percentDecode("a+b%20c"));
		assertEquals("a%2Bb%20c%EC%84%9C", ServiceKeys.strictEncode("a+b c서"));
		assertEquals("100%", ServiceKeys.percentDecode("100%"), "잘린 % 는 그대로 둔다");
	}

	@Test
	void redactsQueryFormsWithoutKnowingTheKey() {
		assertEquals("GET https://x/y?serviceKey=***&a=1", Redactor.redact("GET https://x/y?serviceKey=" + ENCODED + "&a=1"));
		assertEquals("u?ServiceKey=***", Redactor.redact("u?ServiceKey=abc"));
		assertEquals("u?service_key=***&x=1", Redactor.redact("u?service_key=abc&x=1"));
		assertEquals("u?confmKey=***", Redactor.redact("u?confmKey=abc"));
		assertEquals("<a href=\"u?serviceKey=***\">", Redactor.redact("<a href=\"u?serviceKey=abc\">"));
	}

	@Test
	void redactsKnownKeyInEveryEncoding() {
		assertEquals("I/O error: *** and ***", Redactor.redact("I/O error: " + RAW + " and " + ENCODED, RAW));
		// 이중 인코딩·소문자 인코딩으로 섞여 와도 지운다
		assertEquals("x *** y ***", Redactor.redact("x ab%252Bcd%252Fef%253D%253D y ab%2bcd%2fef%3d%3d", RAW));
		// Encoding 키를 넘겨도 원래 키(Decoding)까지 지운다
		assertEquals("k=***", Redactor.redact("k=" + RAW, ENCODED));
		String out = Redactor.redact("timeout calling http://apis.data.go.kr/x?solYear=2026 with " + ENCODED, RAW);
		assertFalse(out.contains("ab%2B"));
	}

	@Test
	void redactEdgeCases() {
		assertNull(Redactor.redact(null, RAW));
		assertEquals("plain", Redactor.redact("plain"));
		assertEquals("plain", Redactor.redact("plain", (String[]) null));
		assertEquals("plain abc", Redactor.redact("plain abc", null, "", "  "));
		assertEquals("abc is short", Redactor.redact("abc is short", "abc"), "4자 미만 값은 평범한 글자를 지울 수 있어 건드리지 않는다");
	}
}

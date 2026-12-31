package com.kressentials.normalize;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kressentials.normalize.testing.PortalFixtures;

/** 포털 응답 형태별 고정 샘플(src/testFixtures/resources/sample/portal)로 정규화를 확인한다 */
public class NormalizerTest {

	static byte[] sample(String name) {
		return PortalFixtures.sample(name);
	}

	static NormalizedResponse run(String name) throws IOException {
		return ResponseNormalizer.normalize(200, sample(name));
	}

	@ParameterizedTest(name = "{0}")
	@CsvSource({
			// 파일, 기대 건수, 기대 HTTP, page.no, page.size, page.total, 형식
			"xml-multi.xml, 2, 200, 1, 10, 2, xml",
			"json-multi.json, 2, 200, 1, 10, 2, json",
			"xml-single.xml, 1, 200, 3, 10, 21, xml",
			"json-single.json, 1, 200, 3, 10, 21, json",
			"xml-empty.xml, 0, 200, 1, 10, 0, xml",
			"json-empty-string.json, 0, 200, 1, 10, 0, json",
			"json-items-array.json, 3, 200, 1, 3, 30, json",
			"odcloud-ok.json, 2, 200, 1, 10, 2, json",
	})
	void itemsAlwaysArrayWithPage(String file, int count, int status, int no, int size, int total, String format)
			throws IOException {
		NormalizedResponse n = run(file);
		assertTrue(n.items().isArray(), file);
		assertEquals(count, n.items().size(), file);
		assertEquals(status, n.status());
		assertEquals(no, n.page().no());
		assertEquals(size, n.page().size());
		assertEquals(total, n.page().total());
		assertEquals(format, n.upstream().format());
		assertNull(n.error());
	}

	@Test
	void xmlAndJsonGiveSameItems() throws IOException {
		JsonNode fromXml = run("xml-single.xml").items();
		JsonNode fromJson = run("json-single.json").items();
		assertEquals(fromJson, fromXml);
		assertEquals("하나뿐", fromXml.get(0).get("name").asText());
	}

	@Test
	void xmlEntitiesAndEmptyElements() throws IOException {
		JsonNode items = run("xml-multi.xml").items();
		assertEquals("둘째 & 셋째", items.get(1).get("name").asText());
		assertEquals("", items.get(0).get("memo").asText());
		assertEquals("0101", items.get(0).get("code").asText(), "형 변환 없이는 문자열 그대로");
	}

	@Test
	void realErrorEnvelopeJsonBecomes401() throws IOException {
		// 2026-12-08 실제 응답 (잘못된 키)
		NormalizedResponse n = ResponseNormalizer.normalize(403, sample("json-error-envelope.json"));
		assertEquals(401, n.status());
		assertEquals("30", n.error().code());
		assertEquals("SERVICE_KEY_IS_NOT_REGISTERED_ERROR", n.error().name());
		assertEquals("등록되지 않은 서비스키", n.error().message());
		assertTrue(n.error().commonTable());
		assertEquals(0, n.items().size());
		assertEquals(403, n.upstream().httpStatus());
	}

	@Test
	void realErrorEnvelopeXmlBecomes401() throws IOException {
		NormalizedResponse n = ResponseNormalizer.normalize(403, sample("xml-error-envelope.xml"));
		assertEquals(401, n.status());
		assertEquals("SERVICE_KEY_IS_NOT_REGISTERED_ERROR", n.error().name());
		assertEquals("xml", n.upstream().format());
	}

	@Test
	void keyNullUsesNameBeforeCode() throws IOException {
		// 실제 응답: 코드 20을 여러 이름이 같이 쓴다. SERVICE_KEY_IS_NULL은 401
		NormalizedResponse n = ResponseNormalizer.normalize(401, sample("json-key-null.json"));
		assertEquals(401, n.status());
		assertEquals("SERVICE_KEY_IS_NULL", n.error().name());
	}

	@Test
	void legacyEnvelopeWithNameInReturnAuthMsg() throws IOException {
		NormalizedResponse n = run("xml-error-envelope-legacy.xml");
		assertEquals(429, n.status());
		assertEquals("LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR", n.error().name());
		assertEquals("SERVICE ERROR", n.error().message());
	}

	@Test
	void errorCodeInsideHttp200() throws IOException {
		NormalizedResponse n = run("json-header-error-200.json");
		assertEquals(429, n.status());
		assertEquals("22", n.upstream().resultCode());
		assertFalse(n.ok());
	}

	@Test
	void noDataIsEmptyListNotError() throws IOException {
		NormalizedResponse n = run("xml-nodata.xml");
		assertEquals(200, n.status());
		assertNull(n.error());
		assertEquals(0, n.items().size());
		assertEquals(0, n.page().total());
	}

	@Test
	void odcloudError() throws IOException {
		// 2026-12-08 실제 응답 (api.odcloud.kr, 키 없음, HTTP 401)
		NormalizedResponse n = ResponseNormalizer.normalize(401, sample("odcloud-error.json"));
		assertEquals(401, n.status());
		assertEquals("-401", n.error().code());
	}

	@Test
	void plainTextAndEmptyBodies() {
		NormalizedResponse text = ResponseNormalizer.normalize(500, "Unexpected errors".getBytes(StandardCharsets.UTF_8));
		assertEquals(500, text.status());
		assertEquals("text", text.upstream().format());
		assertEquals("Unexpected errors", text.error().message());

		NormalizedResponse empty = ResponseNormalizer.normalize(200, new byte[0]);
		assertEquals(502, empty.status());
		assertEquals("none", empty.upstream().format());
	}

	@Test
	void brokenJsonIs502() {
		NormalizedResponse n = ResponseNormalizer.normalize(200, "{\"response\":".getBytes(StandardCharsets.UTF_8));
		assertEquals(502, n.status());
		assertEquals("PARSE_ERROR", n.error().name());
	}

	@Test
	void unknownShapeFindsNestedItems() {
		NormalizedResponse n = ResponseNormalizer.normalize(200,
				"{\"result\":{\"items\":{\"item\":{\"a\":\"1\"}}}}".getBytes(StandardCharsets.UTF_8));
		assertEquals(200, n.status());
		assertEquals(1, n.items().size());
	}

	@Test
	void xmlRejectsDoctypeXxe() {
		String xxe = "<?xml version=\"1.0\"?><!DOCTYPE r [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><response>&x;</response>";
		assertThrows(IllegalArgumentException.class, () -> XmlToJson.parse(xxe.getBytes(StandardCharsets.UTF_8)));
		NormalizedResponse n = ResponseNormalizer.normalize(200, xxe.getBytes(StandardCharsets.UTF_8));
		assertEquals(502, n.status());
	}

	@Test
	void xmlRepeatedElementsBecomeArrayEvenWhenThree() {
		JsonNode j = XmlToJson.parse("<r><a>1</a><a>2</a><a>3</a><b>x</b></r>".getBytes(StandardCharsets.UTF_8));
		assertEquals(3, j.get("r").get("a").size());
		assertEquals("x", j.get("r").get("b").asText());
	}

	@Test
	void coerceNumbersButKeepCodes() throws Exception {
		JsonNode c = Coercer.coerce(run("xml-multi.xml").items());
		assertTrue(c.get(0).get("id").isIntegralNumber());
		assertEquals(1001, c.get(0).get("id").asInt());
		assertTrue(c.get(0).get("value").isBigDecimal());
		assertEquals("12.5", c.get(0).get("value").decimalValue().toPlainString());
		assertEquals(-3, c.get(1).get("value").asInt());
		assertEquals("0101", c.get(0).get("code").asText(), "0으로 시작하면 문자열 유지");
		assertTrue(c.get(0).get("memo").isNull(), "빈 문자열은 null");
		assertEquals("첫째", c.get(0).get("name").asText());
		JsonNode longId = Coercer.coerce(new ObjectMapper().readTree("{\"x\":\"1234567890123456789012\"}"));
		assertTrue(longId.get("x").isTextual(), "19자리 이상은 식별자로 보고 문자열 유지");
	}

	@Test
	void errorTableBasics() {
		assertTrue(PortalErrorCodes.isNormal("00"));
		assertTrue(PortalErrorCodes.isNormal("0000"));
		assertTrue(PortalErrorCodes.isNormal("INFO-000"));
		assertTrue(PortalErrorCodes.isNormal(null));
		assertFalse(PortalErrorCodes.isNormal("30"));
		assertEquals(504, PortalErrorCodes.find("05", null).orElseThrow().httpStatus());
		assertEquals(404, PortalErrorCodes.find("12", null).orElseThrow().httpStatus());
		assertEquals(400, PortalErrorCodes.find("10", null).orElseThrow().httpStatus());
		assertEquals(403, PortalErrorCodes.find("20", "SERVICE_ACCESS_DENIED_ERROR").orElseThrow().httpStatus());
		assertEquals(401, PortalErrorCodes.find("20", "SERVICE_KEY_IS_NULL").orElseThrow().httpStatus());
		assertEquals(403, PortalErrorCodes.find("29", null).orElseThrow().httpStatus());
		assertEquals(429, PortalErrorCodes.find("23", null).orElseThrow().httpStatus());
		assertFalse(PortalErrorCodes.find("99", null).orElseThrow().common(), "공통 표에 없는 코드는 표시");
	}
}

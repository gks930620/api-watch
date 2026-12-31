package com.kressentials.normalize;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.junit.jupiter.api.Test;

import com.kressentials.normalize.testing.PortalFixtures;

/** 입구(PortalResponses)와 결과 접근자. 라이브러리 안내 문서의 예시가 실제로 그렇게 동작하는지도 여기서 확인한다. */
class PortalResponsesTest {

	record Holiday(String dateName, int locdate, String isHoliday) {
	}

	@Test
	void singleObjectAndEmptyStringBothBecomeArrays() {
		// 특일 실제 응답: 1건이면 item이 객체, 0건이면 items가 ""
		NormalizedResponse one = PortalResponses.normalize(PortalFixtures.real("holiday-json-single.json"),
				"application/json;charset=UTF-8");
		assertFalse(one.hasError());
		assertEquals(1, one.items().size());
		assertEquals(1, one.totalCount());
		assertEquals("기독탄신일", one.itemList().get(0).path("dateName").asText());
		assertNull(one.errorCode());
		assertNull(one.errorMessage());
		assertNull(one.describeError());

		NormalizedResponse none = PortalResponses.normalize(PortalFixtures.real("holiday-json-empty.json"), null);
		assertTrue(none.ok());
		assertEquals(List.of(), none.itemList());
		assertEquals(0, none.totalCount());
	}

	@Test
	void itemsAsTypedRecordsFromJsonAndXml() {
		List<Holiday> fromJson = PortalResponses.normalize(PortalFixtures.real("holiday-json-single.json"), null)
				.itemsAs(Holiday.class);
		List<Holiday> fromXml = PortalResponses.normalize(PortalFixtures.real("holiday-xml-single.xml"), "text/xml")
				.itemsAs(Holiday.class);
		assertEquals(List.of(new Holiday("기독탄신일", 20261225, "Y")), fromJson);
		assertEquals(fromJson, fromXml, "JSON은 locdate가 숫자, XML은 글자열이지만 같은 자료형이 된다");
	}

	@Test
	void stringBodyWorksLikeBytes() {
		String json = new String(PortalFixtures.real("vilage-json-2.json"), StandardCharsets.UTF_8);
		String xml = new String(PortalFixtures.real("vilage-xml-2.xml"), StandardCharsets.UTF_8);
		NormalizedResponse j = PortalResponses.normalize(json, "application/json");
		NormalizedResponse x = PortalResponses.normalize(xml, null);
		assertEquals(2, j.items().size());
		assertEquals(2, x.items().size());
		assertEquals(1016, x.totalCount());
		assertEquals("xml", x.upstream().format());
		assertEquals(PortalResponses.coerce(j).items().toString(), PortalResponses.coerce(x).items().toString());
	}

	@Test
	void errorInsideHttp200() {
		// 단기예보 실제 응답: HTTP 200 안에 resultCode 10
		NormalizedResponse n = PortalResponses.normalize(200, PortalFixtures.real("vilage-json-error10.json"), null);
		assertTrue(n.hasError());
		assertEquals("10", n.errorCode());
		assertEquals("INVALID_REQUEST_PARAMETER_ERROR", n.errorName());
		assertEquals("최근 3일 간의 자료만 제공합니다.", n.errorMessage());
		assertEquals(400, n.status());
		assertEquals(0, n.items().size());
		assertEquals("INVALID_REQUEST_PARAMETER_ERROR(10): 최근 3일 간의 자료만 제공합니다.", n.describeError());
	}

	@Test
	void errorEnvelopeWithHttpStatus() {
		// 잘못된 키 실제 응답: HTTP 403 + OpenAPI_ServiceResponse
		NormalizedResponse n = PortalResponses.normalize(403, PortalFixtures.sample("xml-error-envelope.xml"),
				"text/xml;charset=UTF-8");
		assertEquals("30", n.errorCode());
		assertEquals("등록되지 않은 서비스키", n.errorMessage());
		assertEquals("SERVICE_KEY_IS_NOT_REGISTERED_ERROR(30): 등록되지 않은 서비스키 (HTTP 403)", n.describeError());
	}

	@Test
	void unreadableBodiesBecomeErrorsNotExceptions() {
		NormalizedResponse broken = PortalResponses.normalize("{\"response\":", null);
		assertEquals("PARSE_ERROR", broken.errorCode(), "번호가 없으면 이름");
		NormalizedResponse nul = PortalResponses.normalize((byte[]) null, null);
		assertEquals("UNEXPECTED_BODY", nul.errorCode());
		NormalizedResponse nulString = PortalResponses.normalize((String) null, null);
		assertTrue(nulString.hasError());
		NormalizedResponse html = PortalResponses.normalize(503, "Service Unavailable".getBytes(), "text/html");
		assertEquals(503, html.status());
		assertEquals("Service Unavailable", html.errorMessage());
	}

	@Test
	void odcloudShapes() {
		NormalizedResponse ok = PortalResponses.normalize(PortalFixtures.sample("odcloud-ok.json"), null);
		assertEquals(2, ok.items().size());
		assertEquals(2, ok.totalCount());
		NormalizedResponse err = PortalResponses.normalize(401, PortalFixtures.sample("odcloud-error.json"), null);
		assertEquals("-401", err.errorCode());
		assertEquals("인증키는 필수 항목 입니다.", err.errorMessage());
		assertEquals(401, err.status());
	}

	@Test
	void nonUtf8CharsetFromContentType() {
		Charset euckr = Charset.forName("EUC-KR");
		String json = "{\"response\":{\"header\":{\"resultCode\":\"00\",\"resultMsg\":\"NORMAL SERVICE.\"},"
				+ "\"body\":{\"items\":{\"item\":{\"name\":\"한글\"}},\"totalCount\":1}}}";
		NormalizedResponse j = PortalResponses.normalize(200, json.getBytes(euckr), "application/json; charset=EUC-KR");
		assertEquals("한글", j.items().get(0).path("name").asText());

		String xmlNoDecl = "<response><header><resultCode>00</resultCode></header><body><items><item><name>한글</name></item></items></body></response>";
		NormalizedResponse x = PortalResponses.normalize(200, xmlNoDecl.getBytes(euckr), "text/xml;charset=euc-kr");
		assertEquals("한글", x.items().get(0).path("name").asText());

		// XML 선언부에 encoding이 있으면 그쪽을 따른다 (Content-Type이 틀려도)
		String xmlDecl = "<?xml version=\"1.0\" encoding=\"EUC-KR\"?>" + xmlNoDecl;
		NormalizedResponse d = PortalResponses.normalize(200, xmlDecl.getBytes(euckr), "text/xml;charset=ISO-8859-1");
		assertEquals("한글", d.items().get(0).path("name").asText());

		assertNull(PortalResponses.charsetOf("application/json"));
		assertNull(PortalResponses.charsetOf("text/xml; charset=no-such-charset"));
		assertEquals(StandardCharsets.UTF_8, PortalResponses.charsetOf("text/xml; Charset=\"utf-8\""));
	}

	@Test
	void utf8BomIsIgnored() {
		String body = "﻿" + new String(PortalFixtures.real("holiday-json-single.json"), StandardCharsets.UTF_8);
		assertEquals(1, PortalResponses.normalize(body, null).items().size());
		assertEquals(1, PortalResponses.normalize(body.getBytes(StandardCharsets.UTF_8), null).items().size());
		String xml = "﻿" + new String(PortalFixtures.real("holiday-xml-single.xml"), StandardCharsets.UTF_8);
		assertEquals(1, PortalResponses.normalize(xml, null).items().size());
	}

	@Test
	void readmeExamplesAreExact() throws Exception {
		com.fasterxml.jackson.databind.ObjectMapper om = new com.fasterxml.jackson.databind.ObjectMapper();
		assertEquals("{\"items\":[{\"dateKind\":\"01\",\"dateName\":\"기독탄신일\",\"isHoliday\":\"Y\",\"locdate\":20261225,\"seq\":1}],"
				+ "\"page\":{\"no\":1,\"size\":10,\"total\":1},"
				+ "\"upstream\":{\"resultCode\":\"00\",\"resultMsg\":\"NORMAL SERVICE.\",\"format\":\"json\",\"httpStatus\":200}}",
				om.writeValueAsString(PortalResponses.normalize(PortalFixtures.real("holiday-json-single.json"), null)));
		assertEquals("{\"items\":[],"
				+ "\"page\":{\"no\":null,\"size\":null,\"total\":null},"
				+ "\"upstream\":{\"resultCode\":\"10\",\"resultMsg\":\"최근 3일 간의 자료만 제공합니다.\",\"format\":\"json\",\"httpStatus\":200},"
				+ "\"error\":{\"code\":\"10\",\"name\":\"INVALID_REQUEST_PARAMETER_ERROR\",\"message\":\"최근 3일 간의 자료만 제공합니다.\",\"commonTable\":true}}",
				om.writeValueAsString(PortalResponses.normalize(PortalFixtures.real("vilage-json-error10.json"), null)));
		NormalizedResponse xml = PortalResponses.normalize(PortalFixtures.real("holiday-xml-single.xml"), null);
		assertEquals("20261225", xml.items().get(0).path("locdate").asText());
		assertTrue(xml.items().get(0).path("locdate").isTextual());
		NormalizedResponse flat = PortalResponses.normalize(PortalFixtures.real("ftc-flat-error11.json"), null);
		assertEquals(400, flat.status());
		assertEquals("NO_MANDATORY_REQUEST_PARAMETERS_ERROR", flat.errorName());
		NormalizedResponse unknownCode = PortalResponses.normalize(
				"{\"response\":{\"header\":{\"resultCode\":\"77\",\"resultMsg\":\"??\"}}}", null);
		assertEquals(502, unknownCode.status());
	}
}

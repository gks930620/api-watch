package com.kressentials.normalize;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import com.kressentials.normalize.testing.PortalFixtures;


/**
 * 2026-12-08과 2026-12-21에 실제 키로 받은 정상·오류 응답(src/testFixtures/resources/real/)으로 정규화를 확인한다.
 * 보호소 전화·담당자·주소는 지어낸 값으로 바꾸고, 항목 수와 필드 일부를 줄였다.
 */
class PortalRealResponseTest {

	static NormalizedResponse run(String name) throws IOException {
		return ResponseNormalizer.normalize(200, PortalFixtures.real(name));
	}

	@ParameterizedTest(name = "{0}")
	@CsvSource({
			// 파일, 건수, HTTP, page.no, page.size, page.total, 형식, resultCode
			"abandonment-json-2.json,     2, 200, 1, 2,  6255, json, 00", // items.item 배열
			"abandonment-json-1.json,     1, 200, 1, 1,  6255, json, 00", // 1건이어도 배열로 온다
			"abandonment-json-empty.json, 0, 200, 1, 3,     0, json, 00", // 0건: items 가 빈 객체 {}
			"abandonment-xml-2.xml,       2, 200, 1, 2,  6255, xml,  00",
			"abandonment-xml-empty.xml,   0, 200, 1, 3,     0, xml,  00", // <items/>
			"holiday-json-single.json,    1, 200, 1, 10,    1, json, 00", // 1건: items.item 이 객체
			"holiday-json-multi.json,     3, 200, 1, 10,    3, json, 00",
			"holiday-json-empty.json,     0, 200, 1, 10,    0, json, 00", // 0건: items 가 ""
			"holiday-xml-single.xml,      1, 200, 1, 10,    1, xml,  00",
			"holiday-xml-empty.xml,       0, 200, 1, 10,    0, xml,  00",
			"vilage-json-2.json,          2, 200, 1, 2,  1016, json, 00",
			"vilage-xml-2.xml,            2, 200, 1, 2,  1016, xml,  00",
			"ftc-flat-json.json,          1, 200, 1, 10,    1, json, 00", // 감싸는 것 없는 평평한 모양
			"ftc-flat-xml.xml,            1, 200, 1, 10,    1, xml,  00", // <EgovMap> 루트
			// 아래는 2026-12-21에 받은 응답
			"tide-json-2.json,            2, 200, 1, 2,     4, json, 00", // 조석예보: response 없이 header/body가 최상위
			"onbid-json-2.json,           2, 200, 1, 2, 10657, json, 00", // 온비드: 같은 모양, resultMsg는 NORMAL_CODE
			"divisions24-json-2.json,     2, 200, 1, 10,    2, json, 00", // 특일 24절기
			"ultrasrt-json-2.json,        2, 200, 1, 3,     8, json, 00", // 초단기실황
			"rtms-xml-2.xml,              2, 200, 1, 2,    22, xml,  000", // 아파트 실거래가: 정상 코드가 000
			"lostfound-xml-2.xml,         2, 200, 1, 2,  6043, xml,  00", // 경찰청 습득물: XML 선언 없음, items가 건수 뒤에 옴
			"lostfound-portal-xml-2.xml,  2, 200, 1, 2, 11410, xml,  00",
			"pharmacy-xml-2.xml,          2, 200, 1, 2,  5458, xml,  00", // 약국 정보
	})
	void normalShapes(String file, int count, int status, int no, int size, int total, String format, String code)
			throws IOException {
		NormalizedResponse n = run(file);
		assertEquals(status, n.status());
		assertNull(n.error());
		assertTrue(n.items().isArray());
		assertEquals(count, n.items().size());
		assertEquals(no, n.page().no());
		assertEquals(size, n.page().size());
		assertEquals(total, n.page().total());
		assertEquals(format, n.upstream().format());
		assertEquals(code, n.upstream().resultCode());
	}

	@Test
	void odcloudNormalResponse() throws IOException {
		// 청약홈 분양정보(api.odcloud.kr): data 배열, page/perPage/totalCount. resultCode는 없다
		NormalizedResponse n = run("applyhome-odcloud-2.json");
		assertNull(n.error());
		assertEquals(2, n.items().size());
		assertEquals(1, n.page().no());
		assertEquals(2, n.page().size());
		assertEquals(2991, n.page().total());
		assertNull(n.upstream().resultCode());
		assertEquals("대방산업개발 주식회사", n.items().get(1).path("CNSTRCT_ENTRPS_NM").asText());

		NormalizedResponse empty = run("applyhome-odcloud-empty.json");
		assertNull(empty.error());
		assertEquals(0, empty.items().size());
		assertEquals(2991, empty.page().total()); // odcloud의 totalCount는 조건과 무관한 전체 건수다
	}

	@Test
	void responseWithoutPaging() throws IOException {
		// 관세청 품목별 수출입: 쪽 정보가 아예 없다. resultMsg는 "정상서비스."
		NormalizedResponse n = run("customs-xml-2.xml");
		assertNull(n.error());
		assertEquals(2, n.items().size());
		assertNull(n.page().no());
		assertNull(n.page().size());
		assertNull(n.page().total());
		assertEquals("정상서비스.", n.upstream().resultMsg());
	}

	@Test
	void realNoDataErrorIsEmptyList() throws IOException {
		// 온비드는 0건을 {"result":{"resultCode":"03","resultMsg":"NODATA_ERROR"}}로 준다 (HTTP 200)
		NormalizedResponse n = run("onbid-json-nodata03.json");
		assertNull(n.error());
		assertEquals(200, n.status());
		assertEquals(0, n.items().size());
		assertEquals(0, n.page().total());
		assertEquals("03", n.upstream().resultCode());
	}

	@Test
	void errorsInOtherWrappers() throws IOException {
		// 온비드: 오류가 "result" 아래에 온다
		NormalizedResponse onbid = run("onbid-json-error11.json");
		assertEquals(400, onbid.status());
		assertEquals("NO_MANDATORY_REQUEST_PARAMETERS_ERROR", onbid.error().name());
		// 조석예보: response 없이 header만 온다. 없는 관측소는 0건이 아니라 오류 10
		NormalizedResponse tide = run("tide-json-error10.json");
		assertEquals(400, tide.status());
		assertEquals("10", tide.error().code());
	}

	@Test
	void odcloudServerError() throws IOException {
		// 국세청 상태조회가 죽었을 때: HTTP 503에 {"code":-5,"msg":...}
		NormalizedResponse n = ResponseNormalizer.normalize(503, PortalFixtures.real("nts-odcloud-error503.json"));
		assertEquals(503, n.status());
		assertEquals("-5", n.error().code());
		assertEquals("API 서버 오류가 발생하였습니다.", n.error().message());
	}

	@Test
	void holidaySingleObjectBecomesArrayWithSameFields() throws IOException {
		NormalizedResponse json = run("holiday-json-single.json");
		NormalizedResponse xml = run("holiday-xml-single.xml");
		assertEquals("기독탄신일", json.items().get(0).path("dateName").asText());
		// JSON 은 locdate 가 숫자, XML 은 문자열. 형 변환(coerce)을 하면 둘 다 같은 숫자가 된다
		assertTrue(json.items().get(0).path("locdate").isNumber());
		assertTrue(xml.items().get(0).path("locdate").isTextual());
		assertEquals(Coercer.coerce(json.items()).toString(), Coercer.coerce(xml.items()).toString());
		// "01" 은 코드라 문자열 유지
		assertEquals("01", Coercer.coerce(xml.items()).get(0).path("dateKind").asText());
	}

	@Test
	void inBodyErrorKeepsApiMessage() throws IOException {
		for (String f : new String[] { "vilage-json-error10.json", "vilage-xml-error10.xml" }) {
			NormalizedResponse n = run(f);
			assertEquals(400, n.status(), f);
			assertEquals("10", n.error().code());
			assertEquals("INVALID_REQUEST_PARAMETER_ERROR", n.error().name());
			assertEquals("최근 3일 간의 자료만 제공합니다.", n.error().message());
		}
	}

	@Test
	void flatShapeError() throws IOException {
		// 공정위: 필수 변수 누락이 HTTP 200 에 {"resultCode":"11","resultMsg":"ESSENTIAL_PARAMETER_ERROR"} 로 온다
		NormalizedResponse n = run("ftc-flat-error11.json");
		assertEquals(400, n.status());
		assertEquals("11", n.error().code());
		assertEquals("11", n.upstream().resultCode());
		assertEquals(0, n.items().size());
	}

	@Test
	void fixturesHaveNoKey() throws Exception {
		// 자료 폴더의 모든 파일: 키 파라미터 이름도, 포털 키처럼 보이는 긴 Base64 글자열도 없어야 한다
		java.util.regex.Pattern keyLike = java.util.regex.Pattern.compile("[A-Za-z0-9+/%]{60,}={0,2}");
		int checked = 0;
		// Gradle은 테스트를 모듈 폴더에서 돌린다
		for (String dir : new String[] { "real", "sample/portal" }) {
			java.nio.file.Path root = java.nio.file.Path.of("src/testFixtures/resources", dir);
			try (java.util.stream.Stream<java.nio.file.Path> files = java.nio.file.Files.list(root)) {
				for (java.nio.file.Path f : files.toList()) {
					String s = java.nio.file.Files.readString(f);
					assertTrue(!s.toLowerCase().contains("servicekey") && !s.contains("service_key"), f.toString());
					assertTrue(!keyLike.matcher(s).find(), f.toString());
					checked++;
				}
			}
		}
		assertEquals(74, checked, "real 59개 + sample/portal 15개");
	}
}

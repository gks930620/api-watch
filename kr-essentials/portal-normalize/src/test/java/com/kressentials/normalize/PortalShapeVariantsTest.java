package com.kressentials.normalize;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import com.kressentials.normalize.testing.PortalFixtures;

/**
 * 전통형에서 벗어난 모양. 2026-12-27에 public-api-gallery에 저장된 실제 응답(2026-12-21~22에 받음)에서 찾아
 * 2건·필드 8개 안팎으로 줄인 것이다. 고치기 전에는 오류로 보거나, 데이터가 있는데 빈 목록을 주었다.
 */
class PortalShapeVariantsTest {

	static NormalizedResponse run(String name) {
		return PortalResponses.normalize(200, PortalFixtures.real(name));
	}

	static NormalizedResponse json(String body) {
		return PortalResponses.normalize(body, null);
	}

	@ParameterizedTest(name = "{0}")
	@CsvSource(nullValues = "-", value = {
			// 파일, 건수, 전체 건수, 결과 코드, 첫 항목의 필드, 그 값
			"wrapped-apiname-json.json,      2, 539,   00,      UC_SEQ,     70", // {"getFoodKr": {header: {code}, item: []}}
			"wrapped-responsejson-json.json, 2, 10978, 00,      csmtDe,     20210101", // 건수가 header에 있다
			"split-array-json.json,          2, 4295,  00,      pressDt,    2026-12-21", // response: [{header}, {body}]
			"head-row-json.json,             2, 493,   INFO-0,  region_cd,  1171000000", // [{head: [..]}, {row: [..]}]
			"head-row-xml.xml,               2, 320,   INFO-0,  regi,       계",
			"list-only-json.json,            2, 17,    -,       no,         1", // 결과 코드 없이 list만
			"code-k0-json.json,              2, 3250,  K0,      rntstnId,   ST-10",
			"code-c00-json.json,             2, 142,   C00,     tourspotNm, 유성온천",
			"code-info00-xml.xml,            2, 20,    INFO-00, num,        1",
			"code-ok-data-json.json,         2, 24,    OK,      disHour,    00", // {"data": {resultCode, list}}
			"result-code-200-xml.xml,        1, 1,     200,     no,         1", // result_Code
			"item-wrapped-json.json,         2, 46891, 00,      STTEMNT_NO, 20140017002183", // items: [{item: {}}, ..]
			"body-item-json.json,            2, 71,    00,      pblancId,   1534", // body.item
			"body-item-single-json.json,     1, -,     00,      kaptCode,   A15876402", // body.item 객체 하나
			"header-items-json.json,         2, 9064,  00,      id,         21754", // header와 items가 나란히
			"first-is-header-json.json,      1, 1,     0,       INT_NO,     2904", // 배열 첫 칸이 header
			"seoul-bus-xml.xml,              2, -,     0,       arsId,      14905", // msgHeader/msgBody
			"zipcode-xml.xml,                2, 42,    00,      zipNo,      12621", // cmmMsgHeader 옆에 목록
			"servlist-xml.xml,               2, 461,   0,       inqNum,     1206451",
			"result-item-xml.xml,            1, -,     00,      goodId,     1000", // response.result.item
			"reasoncode-xml.xml,             2, 15,    00,      fac_name,   탑정", // header.returnReasonCode
			"news-xml.xml,                   2, 36,    0,       NewsItemId, 148896378",
			"nts-ok-json.json,               1, 1,     OK,      b_no,       1248100998", // 국세청 상태조회
			"nts-ok-xml.xml,                 1, 1,     OK,      BNo,        1248100998",
	})
	void listIsFound(String file, int count, Integer total, String code, String field, String value) {
		NormalizedResponse n = run(file);
		assertNull(n.error());
		assertEquals(200, n.status());
		assertEquals(count, n.items().size());
		assertEquals(total, n.totalCount());
		assertEquals(code, n.upstream().resultCode());
		assertEquals(value, n.items().get(0).path(field).asText());
	}

	@Test
	void severalTablesStayAsTables() {
		// 금융통계: tableList 안에 표마다 items가 있다. 서로 다른 표를 섞지 않고 표를 항목으로 준다
		NormalizedResponse n = run("tablelist-json.json");
		assertFalse(n.hasError());
		assertEquals(1, n.items().size());
		assertEquals(2, n.items().get(0).path("items").path("item").size());
	}

	@Test
	void odcloudXmlEmpty() {
		NormalizedResponse n = run("odcloud-empty-xml.xml");
		assertFalse(n.hasError());
		assertEquals(0, n.items().size());
		assertEquals(6716, n.totalCount());
	}

	@Test
	void seoulBusCodeIsNotPortalCode() {
		// headerCd 3은 포털의 03(데이터 없음)이 아니다. 빈 목록으로 바꾸면 안 된다
		NormalizedResponse n = run("seoul-bus-error-xml.xml");
		assertTrue(n.hasError());
		assertEquals("3", n.errorCode());
		assertEquals("route Id values error", n.errorMessage());
	}

	@Test
	void contentWithoutKnownListIsErrorNotEmpty() {
		// 내용이 있는데 목록을 고를 수 없으면 빈 목록이 아니라 오류로 알린다
		for (String body : new String[] { "{\"name\":\"값\"}", "{\"a\":[{\"x\":1}],\"b\":[{\"y\":1}]}" }) {
			NormalizedResponse n = json("{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":" + body + "}}");
			assertEquals("UNKNOWN_SHAPE", n.errorName(), body);
		}
	}

	@Test
	void emptyBodiesStayEmpty() {
		for (String body : new String[] { "\"\"", "{}", "{\"pageNo\":1,\"totalCount\":0}", "{\"dataList\":\"\",\"totalCount\":0}",
				"{\"items\":\"\",\"pageNo\":99,\"totalCount\":22}" }) {
			NormalizedResponse n = json("{\"response\":{\"header\":{\"resultCode\":\"00\"},\"body\":" + body + "}}");
			assertNull(n.error(), body);
			assertEquals(0, n.items().size(), body);
		}
	}

	@Test
	void unrelatedJsonIsNotTakenAsData() {
		assertEquals("UNKNOWN_SHAPE", json("{\"error\":{\"message\":\"x\"}}").errorName());
		assertTrue(PortalResponses.normalize(500, "{\"errors\":[{\"message\":\"x\"}]}".getBytes()).hasError());
	}
}

package com.kressentials.normalize;

import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * 정리 결과. 포털 응답이 어떤 모양이었든 이 한 가지 모양이 된다.
 * JSON으로 내보내면 { "items": [...], "page": {"no","size","total"}, "upstream": {...}, "error": {...} (오류일 때만) }
 *
 * <p>자주 쓰는 것: {@link #items()} / {@link #itemList()} / {@link #itemsAs(Class)}, {@link #totalCount()},
 * {@link #hasError()}, {@link #errorCode()}, {@link #errorMessage()}, {@link #describeError()}.
 *
 * @param items    항목 배열. 0건·오류일 때도 null이 아니라 빈 배열
 * @param page     쪽 정보. 원본에 없으면 각 값이 null
 * @param upstream 원본이 준 것 그대로 (resultCode, resultMsg, 형식, HTTP 상태)
 * @param error    오류일 때만. 정상이면 null
 * @param status   이 응답을 HTTP로 다시 내보낸다면 쓸 상태. 포털 오류 코드를 HTTP 상태로 옮긴 값이다
 *                 (예: HTTP 200 안의 resultCode 22 → 429). JSON 본문에는 넣지 않는다
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record NormalizedResponse(JsonNode items, Page page, Upstream upstream, ErrorInfo error,
		@JsonIgnore int status) {

	private static final ObjectMapper MAPPER = new ObjectMapper()
			.configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);

	/**
	 * @param no    쪽 번호 (pageNo)
	 * @param size  한 쪽 건수 (numOfRows, odcloud는 perPage)
	 * @param total 전체 건수 (totalCount)
	 */
	public record Page(Integer no, Integer size, Integer total) {
	}

	/**
	 * @param format     원본 형식: xml, json, text, none(본문 없음)
	 * @param httpStatus 원본이 돌려준 HTTP 상태
	 * @param resultCode 원본의 resultCode (오류 봉투면 returnReasonCode, odcloud 오류면 code)
	 * @param resultMsg  원본의 resultMsg
	 * @param elapsedMs  호출에 걸린 시간. 이 라이브러리는 채우지 않는다(호출한 쪽이 채움)
	 * @param cached     캐시에서 꺼낸 응답인지. 이 라이브러리는 채우지 않는다
	 * @param url        원본 URL. 이 라이브러리는 채우지 않는다. 채울 때는 {@link Redactor}로 키를 가린다
	 */
	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record Upstream(String resultCode, String resultMsg, String format, Long elapsedMs, Integer httpStatus,
			Boolean cached, String url) {
	}

	/**
	 * @param code        포털 오류 번호 (예: "30"). 본문을 읽지 못한 경우에는 null
	 * @param name        포털 오류 이름 (예: SERVICE_KEY_IS_NOT_REGISTERED_ERROR). 본문을 읽지 못하면
	 *                    PARSE_ERROR, UNEXPECTED_BODY, UNKNOWN_SHAPE 중 하나
	 * @param message     사람이 읽는 설명. API가 보낸 설명이 있으면 그것, 없으면 오류 코드 표의 설명
	 * @param commonTable 포털 공통 오류 코드 표에 있는 코드인지
	 */
	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record ErrorInfo(String code, String name, String message, Boolean commonTable) {
	}

	/** 오류가 없고 상태가 200인가 */
	public boolean ok() {
		return error == null && status == 200;
	}

	/** 오류인가. {@link #ok()}의 반대 */
	public boolean hasError() {
		return !ok();
	}

	/** 항목을 List로. 0건이면 빈 목록 */
	public List<JsonNode> itemList() {
		List<JsonNode> out = new ArrayList<>();
		if (items != null) {
			items.forEach(out::add);
		}
		return out;
	}

	/**
	 * 항목을 원하는 자료형으로. 자료형에 없는 필드는 무시한다.
	 * XML 응답은 값이 모두 글자열이지만 Jackson이 "20261225" → int 같은 변환은 해 준다.
	 *
	 * @throws IllegalArgumentException 항목을 그 자료형으로 바꿀 수 없을 때
	 */
	public <T> List<T> itemsAs(Class<T> type) {
		List<T> out = new ArrayList<>();
		if (items != null) {
			items.forEach(n -> out.add(MAPPER.convertValue(n, type)));
		}
		return out;
	}

	/** 전체 건수(totalCount). 원본에 없으면 null */
	public Integer totalCount() {
		return page == null ? null : page.total();
	}

	/** 오류 번호. 번호가 없으면 오류 이름. 정상이면 null */
	public String errorCode() {
		if (error == null) {
			return null;
		}
		return error.code() != null ? error.code() : error.name();
	}

	/** 오류 이름 (예: SERVICE_KEY_IS_NOT_REGISTERED_ERROR). 정상이면 null */
	public String errorName() {
		return error == null ? null : error.name();
	}

	/** 오류 설명. 정상이면 null */
	public String errorMessage() {
		return error == null ? null : error.message();
	}

	/** 예외 메시지·로그용 한 줄 설명. 정상이면 null. 예: "SERVICE_KEY_IS_NOT_REGISTERED_ERROR(30): 등록되지 않은 서비스키 (HTTP 403)" */
	public String describeError() {
		if (error == null) {
			return status == 200 ? null : "HTTP " + status;
		}
		StringBuilder sb = new StringBuilder();
		String label = error.name() != null ? error.name() : error.code();
		if (label != null) {
			sb.append(label);
			if (error.code() != null && !error.code().equals(label)) {
				sb.append('(').append(error.code()).append(')');
			}
			sb.append(": ");
		}
		sb.append(error.message() == null ? "" : error.message());
		if (upstream != null && upstream.httpStatus() != null && upstream.httpStatus() != 200) {
			sb.append(" (HTTP ").append(upstream.httpStatus()).append(')');
		}
		return sb.toString();
	}

	/** upstream만 바꾼 사본 (걸린 시간·URL을 채울 때) */
	public NormalizedResponse withUpstream(Upstream u) {
		return new NormalizedResponse(items, page, u, error, status);
	}

	/** items만 바꾼 사본 */
	public NormalizedResponse withItems(JsonNode newItems) {
		return new NormalizedResponse(newItems, page, upstream, error, status);
	}
}

package com.kressentials.normalize;

import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * 공공데이터포털 오류 코드 → HTTP 상태.
 *
 * 출처: 공공데이터포털 "오픈API 에러코드 안내" (https://www.data.go.kr/tcs/dss/selectErrCodePopupView.do, 2026-12-08 확인).
 * 공통 표에 있는 것: 01, 04, 05, 10, 12, 20(SERVICE_KEY_IS_NULL, PERMISSION_DENIED, SERVICE_ACCESS_DENIED_ERROR),
 * 22, 23, 29, 30, 31.
 * 공통 표에 없지만 개별 API 명세에서 흔히 쓰는 것(02, 03, 11, 21, 32, 33, 99)은 COMMON=false로 둔다.
 * 같은 번호(20)를 여러 이름이 쓰므로 이름을 먼저 보고, 없으면 번호로 찾는다.
 */
public final class PortalErrorCodes {

	public record Entry(String code, String name, int httpStatus, String description, boolean common) {
	}

	/** 정상으로 보는 resultCode. 둘째 줄은 실제 응답에서 본 기관별 표기다 (선거, 행정표준코드, 한국지역정보개발원, 대전 관광, 식약처·국세청, 농촌진흥청) */
	public static final Set<String> NORMAL = Set.of("00", "0", "000", "0000", "INFO-000", "NORMAL_SERVICE", "NORMAL_CODE",
			"INFO-00", "INFO-0", "K0", "C00", "OK", "200");

	/** 결과 없음. 오류가 아니라 빈 목록으로 돌려준다 */
	public static final String NO_DATA = "03";

	private static final Map<String, Entry> BY_NAME = Map.ofEntries(
			e("01", "APPLICATION_ERROR", 502, "포털 게이트웨이 내부 오류", true),
			e("02", "DB_ERROR", 502, "제공 기관 DB 오류", false),
			e("03", "NODATA_ERROR", 200, "데이터 없음", false),
			e("04", "HTTP_ERROR", 502, "허용되지 않은 요청이거나 기관 응답 처리 실패", true),
			e("05", "SERVICETIMEOUT_ERROR", 504, "기관 API 연결 실패 또는 응답 시간 초과", true),
			e("10", "INVALID_REQUEST_PARAMETER_ERROR", 400, "요청 파라미터 값이나 형식이 잘못됨", true),
			e("11", "NO_MANDATORY_REQUEST_PARAMETERS_ERROR", 400, "필수 파라미터 없음", false),
			e("12", "NO_OPENAPI_SERVICE_ERROR", 404, "없거나 폐기된 서비스", true),
			e("20", "SERVICE_KEY_IS_NULL", 401, "인증키 없음", true),
			e("20", "PERMISSION_DENIED", 403, "게이트웨이 접근 거부", true),
			e("20", "SERVICE_ACCESS_DENIED_ERROR", 403, "이 API의 이용 권한 없음 (활용신청 확인)", true),
			e("21", "TEMPORARILY_DISABLE_THE_SERVICEKEY_ERROR", 403, "일시적으로 사용할 수 없는 키", false),
			e("22", "LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR", 429, "일일 호출 한도 초과", true),
			e("23", "LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR", 429, "초당 호출 한도 초과", true),
			e("29", "BLACKLIST_IP_ACCESS_ERROR", 403, "차단된 IP", true),
			e("30", "SERVICE_KEY_IS_NOT_REGISTERED_ERROR", 401, "등록되지 않은 인증키", true),
			e("31", "DEADLINE_HAS_EXPIRED_ERROR", 401, "인증키 사용 기간 만료", true),
			e("32", "UNREGISTERED_IP_ERROR", 403, "등록되지 않은 IP", false),
			e("33", "UNSIGNED_CALL_ERROR", 401, "서명되지 않은 호출", false),
			e("99", "UNKNOWN_ERROR", 502, "알 수 없는 오류", false));

	private static final Map<String, Entry> BY_CODE = Map.ofEntries(
			Map.entry("01", BY_NAME.get("APPLICATION_ERROR")),
			Map.entry("02", BY_NAME.get("DB_ERROR")),
			Map.entry("03", BY_NAME.get("NODATA_ERROR")),
			Map.entry("04", BY_NAME.get("HTTP_ERROR")),
			Map.entry("05", BY_NAME.get("SERVICETIMEOUT_ERROR")),
			Map.entry("10", BY_NAME.get("INVALID_REQUEST_PARAMETER_ERROR")),
			Map.entry("11", BY_NAME.get("NO_MANDATORY_REQUEST_PARAMETERS_ERROR")),
			Map.entry("12", BY_NAME.get("NO_OPENAPI_SERVICE_ERROR")),
			Map.entry("20", BY_NAME.get("SERVICE_ACCESS_DENIED_ERROR")),
			Map.entry("21", BY_NAME.get("TEMPORARILY_DISABLE_THE_SERVICEKEY_ERROR")),
			Map.entry("22", BY_NAME.get("LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR")),
			Map.entry("23", BY_NAME.get("LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR")),
			Map.entry("29", BY_NAME.get("BLACKLIST_IP_ACCESS_ERROR")),
			Map.entry("30", BY_NAME.get("SERVICE_KEY_IS_NOT_REGISTERED_ERROR")),
			Map.entry("31", BY_NAME.get("DEADLINE_HAS_EXPIRED_ERROR")),
			Map.entry("32", BY_NAME.get("UNREGISTERED_IP_ERROR")),
			Map.entry("33", BY_NAME.get("UNSIGNED_CALL_ERROR")),
			Map.entry("99", BY_NAME.get("UNKNOWN_ERROR")));

	private PortalErrorCodes() {
	}

	private static Map.Entry<String, Entry> e(String code, String name, int status, String desc, boolean common) {
		return Map.entry(name, new Entry(code, name, status, desc, common));
	}

	public static boolean isNormal(String code) {
		return code == null || NORMAL.contains(code.trim().toUpperCase().replace(' ', '_'));
	}

	/** 이름("SERVICE_KEY_IS_NULL")을 먼저, 없으면 번호("30")로 찾는다 */
	public static Optional<Entry> find(String code, String name) {
		if (name != null) {
			Entry byName = BY_NAME.get(name.trim().toUpperCase());
			if (byName != null) {
				return Optional.of(byName);
			}
		}
		if (code != null) {
			String c = code.trim();
			if (c.length() == 1) {
				c = "0" + c;
			}
			return Optional.ofNullable(BY_CODE.get(c));
		}
		return Optional.empty();
	}
}

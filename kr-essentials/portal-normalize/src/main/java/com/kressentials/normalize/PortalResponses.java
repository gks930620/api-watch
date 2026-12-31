package com.kressentials.normalize;

import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * 이 라이브러리의 입구. 공공데이터포털(data.go.kr) 응답 본문 하나를 받아 한 가지 모양으로 정리한다.
 *
 * <pre>{@code
 * NormalizedResponse r = PortalResponses.normalize(httpStatus, bodyBytes, contentType);
 * if (r.hasError()) {
 *     throw new IllegalStateException(r.describeError()); // "SERVICE_KEY_IS_NOT_REGISTERED_ERROR(30): 등록되지 않은 서비스키 (HTTP 403)"
 * }
 * for (JsonNode item : r.items()) { ... }   // 0건·1건·여러 건 모두 배열
 * Integer total = r.totalCount();
 * }</pre>
 *
 * <p>네트워크 호출은 하지 않는다. 본문을 받아 오는 일은 쓰는 쪽의 HTTP 클라이언트가 한다.
 * 모든 메서드는 상태가 없고 스레드에 안전하다. 본문을 읽지 못해도 예외를 던지지 않고
 * {@link NormalizedResponse#error()}에 담아 돌려준다.
 *
 * <p>형식(XML/JSON)은 Content-Type이 아니라 <b>본문의 첫 글자</b>로 판정한다. 형식 파라미터를 무시하고
 * XML을 주는 API가 있기 때문이다. {@code contentType}은 글자 집합(charset)을 알아내는 데만 쓴다.
 */
public final class PortalResponses {

	private PortalResponses() {
	}

	/**
	 * 본문 글자열을 정리한다. 원본 HTTP 상태는 200으로 본다.
	 *
	 * @param body        응답 본문. null이면 빈 본문으로 본다
	 * @param contentType 응답의 Content-Type 헤더. 몰라도 된다(null). 이미 글자열이라 쓰이지 않는다
	 */
	public static NormalizedResponse normalize(String body, String contentType) {
		return ResponseNormalizer.normalize(200, body == null ? "" : body);
	}

	/**
	 * 본문 바이트를 정리한다. 원본 HTTP 상태는 200으로 본다.
	 *
	 * @param body        응답 본문. null이면 빈 본문으로 본다
	 * @param contentType 응답의 Content-Type 헤더. 몰라도 된다(null)
	 */
	public static NormalizedResponse normalize(byte[] body, String contentType) {
		return normalize(200, body, contentType);
	}

	/**
	 * 원본 HTTP 상태와 함께 정리한다. <b>가능하면 이것을 쓴다.</b> 포털은 키 오류를 HTTP 401/403으로 주기도 하고
	 * HTTP 200 안에 오류 코드를 담기도 해서, 상태를 알려 주면 모양을 알 수 없는 오류 본문도 오류로 판정할 수 있다.
	 *
	 * @param httpStatus  원본이 돌려준 HTTP 상태
	 * @param body        응답 본문. null이면 빈 본문으로 본다
	 * @param contentType 응답의 Content-Type 헤더. 몰라도 된다(null). {@code charset=EUC-KR}처럼 UTF-8이 아닌
	 *                    글자 집합이 적혀 있을 때만 쓴다 (XML은 선언부의 encoding이 먼저다)
	 */
	public static NormalizedResponse normalize(int httpStatus, byte[] body, String contentType) {
		byte[] bytes = body == null ? new byte[0] : body;
		Charset charset = charsetOf(contentType);
		if (charset != null && !StandardCharsets.UTF_8.equals(charset) && !declaresXmlEncoding(bytes)) {
			return ResponseNormalizer.normalize(httpStatus, new String(bytes, charset));
		}
		return ResponseNormalizer.normalize(httpStatus, bytes);
	}

	/** {@link #normalize(int, byte[], String)}에서 Content-Type을 모를 때 */
	public static NormalizedResponse normalize(int httpStatus, byte[] body) {
		return normalize(httpStatus, body, null);
	}

	/**
	 * 항목 안의 숫자 글자열을 숫자로 바꾼 결과를 돌려준다. 규칙은 {@link Coercer} 참고.
	 * XML로 받은 응답과 JSON으로 받은 응답의 값 형을 맞출 때 쓴다.
	 */
	public static NormalizedResponse coerce(NormalizedResponse response) {
		return response.withItems(Coercer.coerce(response.items()));
	}

	/** Content-Type 헤더에서 charset을 꺼낸다. 없거나 모르는 이름이면 null */
	static Charset charsetOf(String contentType) {
		if (contentType == null) {
			return null;
		}
		for (String part : contentType.split(";")) {
			String p = part.trim();
			if (p.toLowerCase(Locale.ROOT).startsWith("charset=")) {
				String name = p.substring("charset=".length()).trim().replace("\"", "").replace("'", "");
				try {
					return Charset.forName(name);
				} catch (RuntimeException e) {
					return null;
				}
			}
		}
		return null;
	}

	private static boolean declaresXmlEncoding(byte[] body) {
		String head = new String(body, 0, Math.min(body.length, 128), StandardCharsets.ISO_8859_1);
		return head.stripLeading().startsWith("<?xml") && head.contains("encoding=");
	}
}

package com.kressentials.normalize;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * 서비스 키 인코딩 정리. 포털은 같은 키를 "Encoding 키"(%2B %2F %3D 가 들어간 것)와
 * "Decoding 키"(+ / = 가 그대로인 것) 두 가지로 보여 준다. 사람들이 어느 쪽을 넣든, 또 클라이언트가 한 번 더
 * 인코딩해 %252B 가 되었든, 원래 키로 되돌린 뒤 정확히 한 번만 인코딩해서 보낸다 (이중 인코딩 방지).
 *
 * 질의 문자열에서 '+'는 보통 공백으로 읽히지만, 서비스 키 안의 '+'는 키의 일부라 그대로 둔다.
 */
public final class ServiceKeys {

	private static final Pattern PERCENT_ESCAPE = Pattern.compile("%[0-9A-Fa-f]{2}");
	private static final int MAX_DECODE_ROUNDS = 3;

	private ServiceKeys() {
	}

	/**
	 * 어떤 모양의 키든 질의 문자열에 그대로 붙일 수 있는 값으로 바꾼다: <b>정확히 한 번만</b> 인코딩된 키.
	 * Decoding 키({@code ab+cd/ef==}), Encoding 키({@code ab%2Bcd%2Fef%3D%3D}), 이중 인코딩된 키
	 * ({@code ab%252Bcd...}) 모두 {@code ab%2Bcd%2Fef%3D%3D}가 된다.
	 *
	 * <p>돌려준 값은 이미 인코딩된 것이므로 <b>URL을 한 번 더 인코딩하는 API에 넘기면 안 된다.</b>
	 * {@code URI.create("https://...?serviceKey=" + ServiceKeys.encodeOnce(key) + "&...")}처럼 쓴다.
	 */
	public static String encodeOnce(String key) {
		return encode(toRaw(key));
	}

	/** 어떤 모양의 키든 원래 키(Decoding 키)로 되돌린다. 키를 저장하거나 비교할 때 쓴다 */
	public static String toRaw(String value) {
		String v = value == null ? "" : value.trim();
		for (int i = 0; i < MAX_DECODE_ROUNDS && PERCENT_ESCAPE.matcher(v).find(); i++) {
			v = percentDecode(v);
		}
		return v;
	}

	/** 원래 키 → 질의 문자열에 넣을 값. 영문·숫자·-_.~ 밖은 모두 %XX */
	public static String encode(String raw) {
		return strictEncode(raw);
	}

	/** {@link #encodeOnce(String)}와 같다 (예전 이름) */
	public static String normalize(String value) {
		return encode(toRaw(value));
	}

	/** '+'를 공백으로 바꾸지 않는 퍼센트 디코딩 */
	public static String percentDecode(String s) {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		byte[] bytes = s.getBytes(StandardCharsets.UTF_8);
		for (int i = 0; i < bytes.length; i++) {
			byte b = bytes[i];
			if (b == '%' && i + 2 < bytes.length && isHex(bytes[i + 1]) && isHex(bytes[i + 2])) {
				out.write(Integer.parseInt(new String(bytes, i + 1, 2, StandardCharsets.US_ASCII), 16));
				i += 2;
			} else {
				out.write(b);
			}
		}
		return out.toString(StandardCharsets.UTF_8);
	}

	/** 영문·숫자·-_.~ 밖은 모두 %XX로 (UTF-8). 공백은 +가 아니라 %20 */
	public static String strictEncode(String s) {
		StringBuilder sb = new StringBuilder();
		for (byte b : s.getBytes(StandardCharsets.UTF_8)) {
			int c = b & 0xFF;
			if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_'
					|| c == '.' || c == '~') {
				sb.append((char) c);
			} else {
				sb.append('%').append(Character.toUpperCase(Character.forDigit(c >> 4, 16)))
						.append(Character.toUpperCase(Character.forDigit(c & 0xF, 16)));
			}
		}
		return sb.toString();
	}

	private static boolean isHex(byte b) {
		return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'f') || (b >= 'A' && b <= 'F');
	}
}

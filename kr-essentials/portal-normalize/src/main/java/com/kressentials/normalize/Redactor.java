package com.kressentials.normalize;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Pattern;


/**
 * 로그·응답·저장되는 오류 메시지에 섞여 나올 수 있는 비밀값을 가린다.
 *
 * 1. 질의 문자열 꼴 serviceKey=, service_key=, confmKey=, authkey=, crtfc_key=, api_key=, apiKey=, ttbkey= 뒤의 값 → ***  (이름의 대소문자는 그대로 둔다)
 * 2. 알고 있는 비밀값 자체 → ***. 원문, URLEncoder 인코딩, 엄격 인코딩(%XX), Encoding 키를 넣은 경우의 원래 키까지
 */
public final class Redactor {

	private static final Pattern QUERY_SECRET = Pattern.compile("(?i)(service_?key|confmKey|authkey|crtfc_key|api_?key|ttbkey)=[^&\\s\"'<>]*");

	/** 이보다 짧은 값은 평범한 글자를 지울 수 있어 값 자체로는 찾지 않는다(질의 꼴은 길이와 무관하게 가린다). */
	static final int MIN_SECRET_LENGTH = 4;

	private Redactor() {
	}

	/**
	 * 글에서 키를 지운 결과를 돌려준다. 예외 메시지, 로그, 원본 URL, 원본 본문을 밖으로 내보내기 전에 쓴다.
	 *
	 * <pre>{@code
	 * Redactor.redact("GET https://apis.data.go.kr/x?serviceKey=ab%2Bcd&pageNo=1") // → "...?serviceKey=***&pageNo=1"
	 * Redactor.redact(e.getMessage(), myKey) // 질의 꼴이 아니어도 키 값 자체를 찾아 지운다
	 * }</pre>
	 *
	 * @param message 가릴 글. null이면 null
	 * @param secrets 알고 있는 키 값들 (Decoding·Encoding 어느 쪽이든). null·빈 값은 건너뛴다
	 */
	public static String redact(String message, String... secrets) {
		if (message == null) {
			return null;
		}
		String out = QUERY_SECRET.matcher(message).replaceAll("$1=***");
		if (secrets == null) {
			return out;
		}
		for (String secret : secrets) {
			for (String form : forms(secret)) {
				out = out.replace(form, "***");
			}
		}
		return out;
	}

	/** 비밀값이 글에 나타날 수 있는 모양들. 긴 것부터 지워야 일부만 남는 일이 없다. */
	static Set<String> forms(String secret) {
		Set<String> out = new LinkedHashSet<>();
		if (secret == null || secret.isBlank()) {
			return out;
		}
		String raw = ServiceKeys.toRaw(secret);
		for (String s : new String[] { secret, raw }) {
			String strict = ServiceKeys.strictEncode(s);
			out.add(ServiceKeys.strictEncode(strict)); // 이중 인코딩
			out.add(strict);
			out.add(strict.toLowerCase().equals(strict) ? strict : lowerHex(strict));
			out.add(URLEncoder.encode(s, StandardCharsets.UTF_8));
			out.add(s);
			out.add(s.replace("/", "\\/")); // JSON 문자열 안
			out.add(s.replace('+', ' ')); // 폼 인코딩에서 공백으로 읽힌 것
		}
		out.removeIf(s -> s.length() < MIN_SECRET_LENGTH);
		return out;
	}

	/** %2B → %2b. 소문자 퍼센트 인코딩으로 오는 경우 */
	private static String lowerHex(String s) {
		return Pattern.compile("%[0-9A-F]{2}").matcher(s).replaceAll(m -> m.group().toLowerCase());
	}
}

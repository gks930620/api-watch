package com.kressentials.normalize;

import java.math.BigDecimal;
import java.util.Iterator;
import java.util.Map;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * 선택적 형 변환. 포털 응답은 숫자도 문자열로 오는 경우가 많다.
 * - "123", "-3" → 정수 (18자리까지. 더 길면 식별자일 가능성이 커서 문자열 유지)
 * - "12.5" → 소수 (BigDecimal로 정밀도 유지)
 * - "" → null
 * - "0101", "007" 처럼 0으로 시작하는 수는 코드·전화번호일 수 있어 문자열 유지
 * - "Y", "N", 날짜("20261208") 등 그 밖의 것은 그대로. 날짜 문자열 "20261208"은 정수가 되니 주의
 */
public final class Coercer {

	private static final Pattern INTEGER = Pattern.compile("^-?(0|[1-9]\\d{0,17})$");
	private static final Pattern DECIMAL = Pattern.compile("^-?(0|[1-9]\\d{0,17})\\.\\d+$");
	private static final JsonNodeFactory F = JsonNodeFactory.withExactBigDecimals(true);

	private Coercer() {
	}

	public static JsonNode coerce(JsonNode node) {
		if (node == null) {
			return null;
		}
		if (node.isArray()) {
			ArrayNode out = F.arrayNode();
			node.forEach(n -> out.add(coerce(n)));
			return out;
		}
		if (node.isObject()) {
			ObjectNode out = F.objectNode();
			Iterator<Map.Entry<String, JsonNode>> it = node.fields();
			while (it.hasNext()) {
				Map.Entry<String, JsonNode> e = it.next();
				out.set(e.getKey(), coerce(e.getValue()));
			}
			return out;
		}
		if (node.isTextual()) {
			return value(node.asText());
		}
		return node;
	}

	static JsonNode value(String s) {
		if (s.isEmpty()) {
			return F.nullNode();
		}
		if (INTEGER.matcher(s).matches()) {
			return F.numberNode(Long.parseLong(s));
		}
		if (DECIMAL.matcher(s).matches()) {
			return F.numberNode(new BigDecimal(s));
		}
		return F.textNode(s);
	}
}

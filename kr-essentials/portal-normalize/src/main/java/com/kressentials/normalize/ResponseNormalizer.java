package com.kressentials.normalize;

import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.kressentials.normalize.NormalizedResponse.ErrorInfo;
import com.kressentials.normalize.NormalizedResponse.Page;
import com.kressentials.normalize.NormalizedResponse.Upstream;

/**
 * 포털 응답 하나를 한 가지 JSON 모양으로 바꾼다. 네트워크와 무관한 순수 클래스.
 * 보통은 입구인 {@link PortalResponses}를 쓰고, 이미 읽은 JSON 트리가 있을 때 {@link #normalizeTree}를 직접 쓴다.
 *
 * 다루는 들쭉날쭉함:
 * - XML/JSON 혼재 → XML은 JSON 트리로 바꿔 같은 규칙을 탄다
 * - response.body.items.item 이 1건이면 객체, 여러 건이면 배열, 0건이면 "" 또는 빈 요소 → 항상 배열
 * - body.items 가 바로 배열인 API → 그대로 배열
 * - 감싸는 것 없이 최상위에 resultCode·totalCount·items 가 있는 API (공정위 1130000 등, XML 루트는 EgovMap)
 * - HTTP 200 안에 담긴 오류 resultCode → 포털 오류 코드 표로 HTTP 상태 변환. 03(NODATA)은 빈 목록 200
 * - OpenAPI_ServiceResponse/cmmMsgHeader 오류 봉투 (XML, JSON 모두) → 오류
 * - odcloud(api.odcloud.kr) 형식 {data, page, perPage, totalCount} 와 {code, msg} 오류
 * - 감싸는 이름이 API 이름인 것(getFoodKr 등), header/body 대신 msgHeader/msgBody·head/row 를 쓰는 것, header와 body가 배열로 쪼개져 오는 것
 * - 목록 이름이 items 가 아닌 것(item, itemList, servList 등) → 목록으로 볼 것이 하나뿐일 때만 그것을 쓴다
 * - body 에 내용이 있는데 목록을 고를 수 없으면 빈 목록이 아니라 오류(UNKNOWN_SHAPE)로 알린다
 * - 형식을 알 수 없거나 본문이 글자뿐이면 → 오류 (원본 HTTP 상태가 4xx/5xx면 따른다)
 */
public final class ResponseNormalizer {

	private static final ObjectMapper JSON = new ObjectMapper();
	private static final JsonNodeFactory F = JsonNodeFactory.instance;

	private ResponseNormalizer() {
	}

	/** 본문 첫 글자로 형식을 판정한다: xml, json, text, none(본문 없음) */
	public static String detectFormat(byte[] body) {
		return detectFormat(new String(body, 0, Math.min(body.length, 64), StandardCharsets.UTF_8));
	}

	/** 본문 첫 글자로 형식을 판정한다: xml, json, text, none(본문 없음) */
	public static String detectFormat(String body) {
		String head = body.substring(0, Math.min(body.length(), 64)).stripLeading();
		if (head.startsWith("\uFEFF")) {
			head = head.substring(1).stripLeading();
		}
		if (head.isEmpty()) {
			return "none";
		}
		if (head.startsWith("<")) {
			return "xml";
		}
		if (head.startsWith("{") || head.startsWith("[")) {
			return "json";
		}
		return "text";
	}

	/**
	 * 본문 바이트를 정리한다. 읽지 못하면 예외 대신 오류({@code PARSE_ERROR}, {@code UNEXPECTED_BODY},
	 * {@code UNKNOWN_SHAPE})가 담긴 결과를 돌려준다.
	 *
	 * @param upstreamStatus 원본이 돌려준 HTTP 상태
	 * @param body           원본 본문 (UTF-8. XML은 선언부의 encoding을 따른다)
	 */
	public static NormalizedResponse normalize(int upstreamStatus, byte[] body) {
		String format = detectFormat(body);
		JsonNode tree;
		try {
			tree = switch (format) {
				case "xml" -> XmlToJson.parse(body);
				case "json" -> JSON.readTree(body);
				default -> null;
			};
		} catch (Exception e) {
			return parseError(upstreamStatus, format);
		}
		if (tree == null) {
			return unexpectedBody(upstreamStatus, format, new String(body, StandardCharsets.UTF_8));
		}
		return normalizeTree(upstreamStatus, format, tree);
	}

	/**
	 * 이미 글자열로 읽은 본문을 정리한다. {@link #normalize(int, byte[])}와 같은 규칙.
	 *
	 * @param upstreamStatus 원본이 돌려준 HTTP 상태
	 */
	public static NormalizedResponse normalize(int upstreamStatus, String body) {
		String s = body.startsWith("\uFEFF") ? body.substring(1) : body;
		String format = detectFormat(s);
		JsonNode tree;
		try {
			tree = switch (format) {
				case "xml" -> XmlToJson.parse(s.stripLeading());
				case "json" -> JSON.readTree(s);
				default -> null;
			};
		} catch (Exception e) {
			return parseError(upstreamStatus, format);
		}
		if (tree == null) {
			return unexpectedBody(upstreamStatus, format, s);
		}
		return normalizeTree(upstreamStatus, format, tree);
	}

	private static NormalizedResponse parseError(int upstreamStatus, String format) {
		return error(upstreamStatus, format, null, null, "PARSE_ERROR", format.toUpperCase() + " 본문을 읽지 못했습니다", null,
				502);
	}

	private static NormalizedResponse unexpectedBody(int upstreamStatus, String format, String raw) {
		String text = raw.trim();
		String msg = text.length() > 200 ? text.substring(0, 200) + "…" : text;
		return error(upstreamStatus, format, null, null, "UNEXPECTED_BODY",
				msg.isEmpty() ? "원본 응답 본문이 비어 있습니다" : msg, null, upstreamStatus >= 400 ? upstreamStatus : 502);
	}

	/**
	 * 이미 읽은 트리를 정규화한다. HTTP 클라이언트가 JsonNode로 바꿔 준 응답에 쓴다.
	 *
	 * @param format 원본 형식 (xml, json). upstream.format에 그대로 들어간다
	 */
	public static NormalizedResponse normalizeTree(int upstreamStatus, String format, JsonNode tree) {
		if (tree == null || tree.isMissingNode() || tree.isNull()) {
			return error(upstreamStatus, format, null, null, "UNEXPECTED_BODY", "원본 응답 본문이 비어 있습니다", null,
					upstreamStatus >= 400 ? upstreamStatus : 502);
		}

		// 1) 오류 봉투: OpenAPI_ServiceResponse / cmmMsgHeader
		JsonNode envelope = tree.path("OpenAPI_ServiceResponse");
		if (!envelope.isMissingNode()) {
			return fromErrorEnvelope(upstreamStatus, format, envelope.path("cmmMsgHeader"));
		}

		// 2) odcloud 모양: 성공은 data와 건수, 실패는 code와 msg. XML은 <results> 아래에 같은 모양이 온다
		JsonNode od = tree.isObject() && tree.size() == 1 ? tree.elements().next() : tree;
		if (od.has("data") && !od.has("resultCode")
				&& (od.has("totalCount") || od.has("perPage") || od.has("currentCount"))) {
			Page page = new Page(intOf(od.path("page")), intOf(od.path("perPage")),
					intOf(od.has("totalCount") ? od.path("totalCount") : od.path("matchCount")));
			return new NormalizedResponse(items(od.path("data")), page,
					new Upstream(null, null, format, null, upstreamStatus, null, null), null, 200);
		}
		if (tree.has("code") && tree.has("msg") && tree.size() <= 3) {
			String code = tree.path("code").asText();
			int status = upstreamStatus >= 400 ? upstreamStatus : 502;
			return error(upstreamStatus, format, code, tree.path("msg").asText(), null, tree.path("msg").asText(), null,
					status);
		}

		// 3) 전통형과 그 변형: header/body, 평평한 모양, API 이름으로 감싼 모양
		NormalizedResponse portal = fromPortal(upstreamStatus, format, unwrap(tree));
		if (portal != null) {
			return portal;
		}

		// 4) 그 밖: 어딘가의 items를 찾는다
		Optional<JsonNode> found = findKey(tree, "items", 0);
		if (found.isPresent()) {
			return new NormalizedResponse(items(found.get()), new Page(null, null, null),
					new Upstream(null, null, format, null, upstreamStatus, null, null), null,
					upstreamStatus >= 400 ? upstreamStatus : 200);
		}
		if (tree.isArray()) {
			return new NormalizedResponse(items(tree), new Page(null, null, null),
					new Upstream(null, null, format, null, upstreamStatus, null, null), null,
					upstreamStatus >= 400 ? upstreamStatus : 200);
		}
		return unknownShape(upstreamStatus, format, null, null);
	}

	private static NormalizedResponse unknownShape(int upstreamStatus, String format, String code, String msg) {
		return error(upstreamStatus, format, code, msg, "UNKNOWN_SHAPE", "알 수 없는 응답 모양입니다. 원본 응답을 확인하세요", null,
				upstreamStatus >= 400 ? upstreamStatus : 502);
	}

	private static NormalizedResponse fromErrorEnvelope(int upstreamStatus, String format, JsonNode header) {
		String errMsg = header.path("errMsg").asText(null);
		String authMsg = header.path("returnAuthMsg").asText(null);
		String code = header.path("returnReasonCode").asText(null);
		// 실제 응답(2026-12-08)은 errMsg에 코드 이름, returnAuthMsg에 한국어 설명이 온다.
		// 예전 문서의 예시는 errMsg="SERVICE ERROR", returnAuthMsg에 코드 이름. 둘 다 받는다.
		String name = isCodeName(errMsg) ? errMsg : (isCodeName(authMsg) ? authMsg : null);
		String message = name == errMsg ? authMsg : errMsg;
		Optional<PortalErrorCodes.Entry> entry = PortalErrorCodes.find(code, name);
		int status = entry.map(PortalErrorCodes.Entry::httpStatus).orElse(upstreamStatus >= 400 ? upstreamStatus : 502);
		if (status == 200) {
			status = 502; // 오류 봉투 안의 03은 정상으로 볼 수 없다
		}
		String finalName = name != null ? name : entry.map(PortalErrorCodes.Entry::name).orElse(null);
		String finalMessage = message != null && !message.isBlank() ? message
				: entry.map(PortalErrorCodes.Entry::description).orElse("포털 오류");
		return error(upstreamStatus, format, code, finalName, finalName, finalMessage,
				entry.map(PortalErrorCodes.Entry::common).orElse(null), status);
	}

	private static final String[] HEADER = { "header", "head", "msgHeader", "cmmMsgHeader" };
	private static final String[] BODY = { "body", "msgBody" };
	/** 결과 코드 자리. code와 returnCode 같은 흔한 이름은 header 안에서만 결과 코드로 본다 */
	private static final String[] CODE = { "resultCode", "statusCode" };
	private static final String[] HEADER_CODE = { "resultCode", "code", "returnReasonCode", "returnCode" };
	private static final String[] MSG = { "resultMsg", "resultMessage", "message", "headerMsg", "returnAuthMsg", "errMsg" };
	private static final String[] PAGE_NO = { "pageNo", "currentPage", "page" };
	private static final String[] PAGE_SIZE = { "numOfRows", "countPerPage", "perPage", "rowNum", "size" };
	private static final String[] TOTAL = { "totalCount", "matchCnt", "count", "cnt" };
	/** 목록이 아니라 곁가지 정보로 보는 이름 (이름은 {@link #key}로 다듬은 모양) */
	private static final Set<String> META = metaNames();

	/** 바깥 껍데기 하나를 벗긴다. {"response": {...}}, XML 루트(EgovMap 등), API 이름({"getFoodKr": {...}}) */
	private static JsonNode unwrap(JsonNode tree) {
		JsonNode inner = tree;
		if (tree.path("response").isContainerNode()) {
			inner = tree.path("response");
		} else if (tree.isObject() && tree.size() == 1) {
			JsonNode only = tree.elements().next();
			String name = key(tree.fieldNames().next());
			boolean part = META.contains(name) || name.equals("body") || name.equals("items") || name.equals("item");
			if (!part && (only.isObject() || mergeParts(only) != null)) {
				inner = only;
			}
		}
		// [{"resultCode": .., "totalCount": ..}, {항목}, {항목}]: 첫 칸이 header 노릇을 하고 나머지가 목록이다
		if (inner.isArray() && inner.path(0).has("resultCode") && !inner.path(1).has("resultCode")) {
			ObjectNode split = F.objectNode();
			ArrayNode rest = F.arrayNode();
			for (int i = 1; i < inner.size(); i++) {
				rest.add(inner.get(i));
			}
			split.set("header", inner.get(0));
			split.set("body", rest);
			return split;
		}
		JsonNode merged = inner.isArray() ? mergeParts(inner) : null;
		return merged != null ? merged : inner;
	}

	/**
	 * [{"header": ..}, {"body": ..}]처럼 한 응답이 배열로 쪼개져 온 것을 객체 하나로 합친다.
	 * 이름이 겹치면(평범한 목록이면) 합치지 않고 null.
	 */
	private static ObjectNode mergeParts(JsonNode array) {
		if (!array.isArray() || array.size() < 2) {
			return null;
		}
		ObjectNode out = F.objectNode();
		for (JsonNode part : array) {
			if (!part.isObject()) {
				return null;
			}
			for (Iterator<Map.Entry<String, JsonNode>> it = part.fields(); it.hasNext();) {
				Map.Entry<String, JsonNode> e = it.next();
				if (out.has(e.getKey())) {
					return null;
				}
				out.set(e.getKey(), e.getValue());
			}
		}
		return out;
	}

	/** 전통형과 변형을 정리한다. 포털 응답이라고 볼 근거가 없으면 null */
	private static NormalizedResponse fromPortal(int upstreamStatus, String format, JsonNode r) {
		if (!r.isObject()) {
			return null;
		}
		JsonNode header = get(r, HEADER);
		if (header.isArray()) {
			JsonNode merged = mergeParts(header);
			header = merged != null ? merged : F.missingNode();
		}
		JsonNode result = header.path("RESULT"); // 행정표준코드: head 안의 RESULT에 결과 코드가 있다
		JsonNode body = get(r, BODY);

		String code = firstText(HEADER_CODE, result, header);
		if (code == null) {
			code = firstText(CODE, r);
		}
		// 서울 버스의 headerCd는 포털 코드 표와 다른 번호 체계다
		String ownCode = code == null ? firstText(new String[] { "headerCd" }, header) : null;
		String msg = firstText(MSG, result, header, r);
		Page page = new Page(firstInt(PAGE_NO, body, header, r), firstInt(PAGE_SIZE, body, header, r),
				firstInt(TOTAL, body, header, r));

		if (ownCode != null && !ownCode.equals("0")) {
			return new NormalizedResponse(F.arrayNode(), page,
					new Upstream(ownCode, msg, format, null, upstreamStatus, null, null),
					new ErrorInfo(ownCode, null, msg, null), upstreamStatus >= 400 ? upstreamStatus : 502);
		}
		Upstream up = new Upstream(code != null ? code : ownCode, msg, format, null, upstreamStatus, null, null);

		if (!PortalErrorCodes.isNormal(code)) {
			Optional<PortalErrorCodes.Entry> entry = PortalErrorCodes.find(code, msg);
			if (PortalErrorCodes.NO_DATA.equals(normalizeCode(code))) {
				return new NormalizedResponse(F.arrayNode(), new Page(page.no(), page.size(), 0), up, null, 200);
			}
			int status = entry.map(PortalErrorCodes.Entry::httpStatus).orElse(upstreamStatus >= 400 ? upstreamStatus : 502);
			// API 가 자기 설명을 넣어 보내면(예: "최근 3일 간의 자료만 제공합니다.") 그걸 쓴다. 코드 이름뿐이면 표의 설명.
			String message = msg != null && !msg.isBlank() && !isCodeName(msg) ? msg
					: entry.map(PortalErrorCodes.Entry::description).orElse(msg);
			return new NormalizedResponse(F.arrayNode(), page, up,
					new ErrorInfo(code, entry.map(PortalErrorCodes.Entry::name).orElse(msg), message,
							entry.map(PortalErrorCodes.Entry::common).orElse(null)),
					status);
		}

		boolean evidence = up.resultCode() != null || !header.isMissingNode() || !body.isMissingNode()
				|| r.has("items");
		if (!evidence) {
			// 결과 코드도 header도 없다. 객체 배열이 딱 하나 있을 때만 목록으로 본다
			JsonNode only = upstreamStatus >= 400 ? null : onlyList(r, false);
			return only == null || !only.isArray() ? null : new NormalizedResponse(items(only), page, up, null, 200);
		}
		ArrayNode list = listIn(body.isMissingNode() ? r : body);
		if (list == null) {
			return unknownShape(upstreamStatus, format, up.resultCode(), msg);
		}
		return new NormalizedResponse(list, page, up, null, upstreamStatus >= 400 ? upstreamStatus : 200);
	}

	/** 목록을 꺼낸다. 데이터가 없으면 빈 배열, 내용은 있는데 어느 것이 목록인지 모르면 null */
	private static ArrayNode listIn(JsonNode node) {
		if (!node.isObject()) {
			return node.isValueNode() && !isBlank(node) ? null : items(node);
		}
		if (node.has("items")) {
			return items(node.get("items"));
		}
		if (node.has("item")) {
			return items(node.get("item"));
		}
		JsonNode only = onlyList(node, true);
		if (only == null) {
			return hasContent(node) ? null : F.arrayNode();
		}
		if (only.isObject() && (only.has("items") || only.has("item") || only.has("Item"))) {
			return only.has("Item") ? items(only.get("Item")) : listIn(only);
		}
		return items(only);
	}

	/** 목록으로 볼 수 있는 것이 하나뿐이면 그것. 객체 배열을 먼저 보고, 없으면(allowObject) 객체 하나를 본다(XML의 1건) */
	private static JsonNode onlyList(JsonNode node, boolean allowObject) {
		JsonNode array = null;
		JsonNode object = null;
		int arrays = 0;
		int objects = 0;
		for (Iterator<Map.Entry<String, JsonNode>> it = node.fields(); it.hasNext();) {
			Map.Entry<String, JsonNode> e = it.next();
			JsonNode v = e.getValue();
			if (META.contains(key(e.getKey())) || v.isEmpty()) {
				continue;
			}
			if (v.isArray() && v.get(0).isObject()) {
				array = v;
				arrays++;
			} else if (v.isObject()) {
				object = v;
				objects++;
			}
		}
		if (arrays > 0) {
			return arrays == 1 ? array : null;
		}
		return allowObject && objects == 1 ? object : null;
	}

	/** 곁가지 정보 말고 값이 든 칸이 있나 */
	private static boolean hasContent(JsonNode node) {
		for (Iterator<Map.Entry<String, JsonNode>> it = node.fields(); it.hasNext();) {
			Map.Entry<String, JsonNode> e = it.next();
			if (!META.contains(key(e.getKey())) && !isBlank(e.getValue())) {
				return true;
			}
		}
		return false;
	}

	private static boolean isBlank(JsonNode v) {
		return v.isNull() || v.isMissingNode() || (v.isContainerNode() ? v.isEmpty() : v.asText().isBlank());
	}

	private static Set<String> metaNames() {
		Set<String> out = new HashSet<>(Set.of("datatype", "type", "totalpage", "requestcnt", "successyn"));
		for (String[] names : new String[][] { HEADER, CODE, MSG, PAGE_NO, PAGE_SIZE, TOTAL }) {
			for (String n : names) {
				out.add(key(n));
			}
		}
		return out;
	}

	/** 이름을 견줄 때 쓰는 모양: 소문자, 밑줄 없음. status_code, StatusCode, statusCode를 같게 본다 */
	private static String key(String name) {
		return name.replace("_", "").toLowerCase(Locale.ROOT);
	}

	/** 앞의 이름부터 찾는다. 똑같은 이름이 없으면 대소문자와 밑줄을 무시하고 찾는다 */
	private static JsonNode get(JsonNode node, String... names) {
		for (String n : names) {
			if (node.has(n)) {
				return node.get(n);
			}
		}
		for (String n : names) {
			for (Iterator<String> it = node.fieldNames(); it.hasNext();) {
				String f = it.next();
				if (key(f).equals(key(n))) {
					return node.get(f);
				}
			}
		}
		return F.missingNode();
	}

	private static String firstText(String[] names, JsonNode... nodes) {
		for (JsonNode node : nodes) {
			JsonNode v = get(node, names);
			if (v.isValueNode() && !v.isNull()) {
				return v.asText();
			}
		}
		return null;
	}

	private static Integer firstInt(String[] names, JsonNode... nodes) {
		for (JsonNode node : nodes) {
			for (String n : names) {
				Integer v = intOf(get(node, n));
				if (v != null) {
					return v;
				}
			}
		}
		return null;
	}

	/** 객체/배열/빈 문자열/빈 요소/{"item": ...} 를 항상 배열로 */
	static ArrayNode items(JsonNode node) {
		ArrayNode out = F.arrayNode();
		if (node == null || node.isMissingNode() || node.isNull()) {
			return out;
		}
		if (node.isTextual()) {
			return out; // "" (0건). 글자가 있으면 모양을 알 수 없으니 버린다
		}
		if (node.isArray()) {
			// [{"item": {..}}, {"item": {..}}] 는 한 겹 벗긴다
			boolean wrapped = !node.isEmpty();
			for (JsonNode e : node) {
				wrapped &= e.isObject() && e.size() == 1 && e.path("item").isContainerNode();
			}
			for (JsonNode e : node) {
				if (wrapped) {
					out.addAll(items(e.get("item")));
				} else {
					out.add(e);
				}
			}
			return out;
		}
		if (node.isObject()) {
			if (node.isEmpty()) {
				return out;
			}
			if (node.size() == 1 && node.has("item")) {
				return items(node.get("item"));
			}
			out.add(node);
		}
		return out;
	}

	private static Optional<JsonNode> findKey(JsonNode node, String key, int depth) {
		if (depth > 6 || node == null) {
			return Optional.empty();
		}
		if (node.isObject()) {
			if (node.has(key)) {
				return Optional.of(node.get(key));
			}
			Iterator<Map.Entry<String, JsonNode>> it = node.fields();
			while (it.hasNext()) {
				Optional<JsonNode> r = findKey(it.next().getValue(), key, depth + 1);
				if (r.isPresent()) {
					return r;
				}
			}
		}
		return Optional.empty();
	}

	private static NormalizedResponse error(int upstreamStatus, String format, String code, String resultMsg,
			String name, String message, Boolean common, int status) {
		return new NormalizedResponse(F.arrayNode(), new Page(null, null, null),
				new Upstream(code, resultMsg, format, null, upstreamStatus, null, null),
				new ErrorInfo(code, name, message, common), status);
	}

	private static boolean isCodeName(String s) {
		return s != null && s.matches("[A-Z][A-Z0-9_]*_[A-Z0-9_]+");
	}

	private static String normalizeCode(String code) {
		if (code == null) {
			return null;
		}
		String c = code.trim();
		return c.length() == 1 ? "0" + c : c;
	}

	static Integer intOf(JsonNode n) {
		if (n == null || n.isMissingNode() || n.isNull()) {
			return null;
		}
		if (n.isNumber()) {
			return n.intValue();
		}
		try {
			return Integer.parseInt(n.asText().trim());
		} catch (NumberFormatException e) {
			return null;
		}
	}
}

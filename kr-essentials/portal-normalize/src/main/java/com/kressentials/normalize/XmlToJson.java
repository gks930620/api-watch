package com.kressentials.normalize;

import java.io.ByteArrayInputStream;
import java.io.StringReader;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;

import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * 포털 XML 응답을 JSON 트리로 바꾼다. 포털 JSON 응답과 같은 모양이 되도록:
 * - 루트 요소 이름이 최상위 키가 된다 ({"response": {...}})
 * - 자식 요소가 없는 요소는 문자열 (빈 요소 &lt;items/&gt; 는 "")
 * - 같은 이름의 자식이 여러 개면 배열, 하나면 객체 (포털 JSON의 "1건이면 객체" 와 같은 모양. 통일은 다음 단계에서 한다)
 * - 속성은 무시한다 (포털 응답에서 쓰는 곳을 확인하지 못했다)
 *
 * 보안: DTD와 외부 엔티티를 막는다 (XXE 방지).
 *
 * <p>보통은 {@link PortalResponses}가 알아서 부른다. XML → JSON 변환만 따로 필요할 때 직접 쓴다.
 */
public final class XmlToJson {

	private static final JsonNodeFactory F = JsonNodeFactory.instance;

	private XmlToJson() {
	}

	/**
	 * XML 바이트를 JSON 트리로 바꾼다. 글자 집합은 XML 선언부(encoding)를 따른다.
	 *
	 * @throws IllegalArgumentException XML이 아니거나 DTD가 들어 있을 때
	 */
	public static JsonNode parse(byte[] xml) {
		return parse(new InputSource(new ByteArrayInputStream(xml)));
	}

	/**
	 * 이미 글자열로 읽은 XML을 JSON 트리로 바꾼다. 선언부의 encoding은 무시된다.
	 *
	 * @throws IllegalArgumentException XML이 아니거나 DTD가 들어 있을 때
	 */
	public static JsonNode parse(String xml) {
		return parse(new InputSource(new StringReader(xml)));
	}

	private static JsonNode parse(InputSource source) {
		try {
			DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
			dbf.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
			dbf.setFeature("http://xml.org/sax/features/external-general-entities", false);
			dbf.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
			dbf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
			dbf.setXIncludeAware(false);
			dbf.setExpandEntityReferences(false);
			dbf.setNamespaceAware(false);
			DocumentBuilder db = dbf.newDocumentBuilder();
			db.setErrorHandler(null);
			Element root = db.parse(source).getDocumentElement();
			ObjectNode out = F.objectNode();
			out.set(root.getTagName(), convert(root));
			return out;
		} catch (Exception e) {
			throw new IllegalArgumentException("XML을 읽지 못했습니다: " + e.getClass().getSimpleName());
		}
	}

	static JsonNode convert(Element el) {
		NodeList children = el.getChildNodes();
		boolean hasElement = false;
		for (int i = 0; i < children.getLength(); i++) {
			if (children.item(i).getNodeType() == Node.ELEMENT_NODE) {
				hasElement = true;
				break;
			}
		}
		if (!hasElement) {
			return F.textNode(el.getTextContent().trim());
		}
		ObjectNode obj = F.objectNode();
		java.util.Set<String> repeated = new java.util.HashSet<>();
		for (int i = 0; i < children.getLength(); i++) {
			Node n = children.item(i);
			if (n.getNodeType() != Node.ELEMENT_NODE) {
				continue;
			}
			Element child = (Element) n;
			String name = child.getTagName();
			JsonNode value = convert(child);
			JsonNode existing = obj.get(name);
			if (existing == null) {
				obj.set(name, value);
			} else if (repeated.contains(name)) {
				((ArrayNode) existing).add(value);
			} else {
				ArrayNode arr = F.arrayNode();
				arr.add(existing);
				arr.add(value);
				obj.set(name, arr);
				repeated.add(name);
			}
		}
		return obj;
	}
}

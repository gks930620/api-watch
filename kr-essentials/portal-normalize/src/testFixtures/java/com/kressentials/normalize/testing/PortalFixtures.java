package com.kressentials.normalize.testing;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;

/**
 * 테스트용 포털 응답 자료. 배포물에는 들어가지 않는다.
 *
 * <ul>
 * <li>{@link #real(String)}: 2026-12-08부터 2026-12-22까지 실제 키로 받은 정상·오류 응답 59개 (real/). 항목 수와 필드를 줄이고
 * 보호소 전화·담당자·주소는 지어낸 값으로 바꿨다. 키는 없다.</li>
 * <li>{@link #sample(String)}: 응답 모양별 샘플 15개 (sample/portal/). 오류 봉투 3개와 odcloud 오류 1개는 실제 응답이고
 * 나머지는 흔한 모양을 본뜬 것이다.</li>
 * </ul>
 */
public final class PortalFixtures {

	private PortalFixtures() {
	}

	public static byte[] real(String name) {
		return read("/real/" + name);
	}

	public static byte[] sample(String name) {
		return read("/sample/portal/" + name);
	}

	private static byte[] read(String path) {
		try (InputStream in = PortalFixtures.class.getResourceAsStream(path)) {
			if (in == null) {
				throw new IllegalArgumentException("테스트 자료가 없습니다: " + path);
			}
			return in.readAllBytes();
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
	}
}

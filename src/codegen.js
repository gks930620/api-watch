// 복사할 코드를 만든다. 빌드할 때(Node)와 화면에서 값을 바꿀 때(브라우저) 같은 함수를 쓴다.
// 브라우저용으로는 build.js가 이 파일에서 export 낱말만 떼어 app.js에 붙인다. import를 쓰지 않는다.
// spec: { method, url, keyParam, query: [[이름, 값], ...], body: 글자 | null, noKey }

export function maskedUrl(spec) {
  const parts = [];
  if (!spec.noKey) parts.push(`${spec.keyParam}=***`);
  for (const [k, v] of spec.query) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  return parts.length ? `${spec.url}?${parts.join('&')}` : spec.url;
}

const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

export function codeCurl(spec) {
  const lines = [];
  if (spec.method === 'GET') {
    lines.push(`# *** 자리에 발급받은 Decoding 키를 넣는다`);
    lines.push(`curl -G "${spec.url}" \\`);
    const args = [`--data-urlencode "${spec.keyParam}=***"`, ...spec.query.map(([k, v]) => `--data-urlencode "${q(k)}=${q(v)}"`)];
    lines.push(args.map((a) => `  ${a}`).join(' \\\n'));
  } else {
    lines.push(`# *** 자리에 발급받은 Encoding 키를 넣는다 (주소에 바로 붙이므로 인코딩된 키)`);
    lines.push(`curl -X POST "${maskedUrl(spec)}" \\`);
    lines.push(`  -H "Content-Type: application/json" \\`);
    lines.push(`  -d '${spec.body ?? ''}'`);
  }
  return lines.join('\n');
}

export function codePython(spec) {
  const params = [`    "${spec.keyParam}": KEY,`, ...spec.query.map(([k, v]) => `    "${q(k)}": "${q(v)}",`)].join('\n');
  const head = `import os\nimport requests\n\n# 환경 변수에 Decoding 키를 넣어 둔다. requests가 알아서 인코딩한다.\nKEY = os.environ["DATA_GO_KR_KEY"]\n\nparams = {\n${params}\n}\n`;
  if (spec.method === 'GET') {
    return `${head}res = requests.get("${spec.url}", params=params, timeout=10)\nprint(res.status_code)\nprint(res.text)  # 오류일 때는 모양이 다르므로 먼저 글자로 확인한다`;
  }
  return `${head}body = ${spec.body ?? '{}'}\nres = requests.post("${spec.url}", params=params, json=body, timeout=10)\nprint(res.status_code)\nprint(res.text)`;
}

export function codeJavaScript(spec) {
  const params = [`  ${spec.keyParam}: KEY,`, ...spec.query.map(([k, v]) => `  ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : `"${q(k)}"`}: "${q(v)}",`)].join('\n');
  const head = `// Node 18 이상. 환경 변수에 Decoding 키를 넣어 둔다. URLSearchParams가 인코딩한다.\nconst KEY = process.env.DATA_GO_KR_KEY;\n\nconst params = new URLSearchParams({\n${params}\n});\n`;
  if (spec.method === 'GET') {
    return `${head}const res = await fetch(\`${spec.url}?\${params}\`);\nconst text = await res.text(); // 오류일 때는 JSON이 아닐 수 있다\nconsole.log(res.status, text);`;
  }
  return `${head}const res = await fetch(\`${spec.url}?\${params}\`, {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify(${spec.body ?? '{}'}),\n});\nconsole.log(res.status, await res.text());`;
}

export function codeJava(spec) {
  const puts = spec.query.map(([k, v]) => `        params.put("${q(k)}", "${q(v)}");`).join('\n');
  const send = spec.method === 'GET'
    ? `        HttpRequest request = HttpRequest.newBuilder(URI.create(url))\n                .timeout(Duration.ofSeconds(10))\n                .GET()\n                .build();`
    : `        String body = "${q(spec.body ?? '{}')}";\n        HttpRequest request = HttpRequest.newBuilder(URI.create(url))\n                .timeout(Duration.ofSeconds(10))\n                .header("Content-Type", "application/json")\n                .POST(HttpRequest.BodyPublishers.ofString(body))\n                .build();`;
  return `import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.stream.Collectors;

// Java 11 이상. 환경 변수에 Decoding 키를 넣어 둔다.
public class Example {
    public static void main(String[] args) throws Exception {
        Map<String, String> params = new LinkedHashMap<>();
        params.put("${spec.keyParam}", System.getenv("DATA_GO_KR_KEY"));
${puts}

        String query = params.entrySet().stream()
                .map(e -> e.getKey() + "=" + URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
        String url = "${spec.url}?" + query;

${send}
        HttpResponse<String> response = HttpClient.newHttpClient()
                .send(request, HttpResponse.BodyHandlers.ofString());
        System.out.println(response.statusCode());
        System.out.println(response.body()); // 오류일 때는 모양이 다르므로 먼저 글자로 확인한다
    }
}`;
}

export function allCode(spec) {
  return { curl: codeCurl(spec), java: codeJava(spec), python: codePython(spec), javascript: codeJavaScript(spec) };
}

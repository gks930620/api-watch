# api-watch

한국에서 많이 쓰는 공개 API가 **살아 있는지, 응답 구조가 바뀌었는지, 문서가 수정됐는지**를 주기적으로 확인해 기록하고, 상태 페이지와 변경 알림 피드(RSS)로 보여 준다.

서버가 필요 없다. Node 스크립트가 점검하고 결과를 JSON 파일로 쌓으며, 정적 사이트를 만든다. 외부 패키지를 쓰지 않는다. GitHub Actions가 6시간마다 돌려 GitHub Pages에 올린다.

## 실행

Node 20 이상이 필요하다.

```bash
npm run watch   # 점검 후 사이트 생성 (check + build)
npm test        # 테스트
```

`site/index.html`을 브라우저로 열면 상태판이 보인다.

공공데이터포털 API까지 확인하려면 환경 변수 `DATA_GO_KR_KEY`에 포털 일반 인증키를 넣는다(Encoding·Decoding 어느 쪽이든 된다). 없으면 그 API들은 호출하지 않고 "키 없음"으로 표시한다.

```bash
# macOS / Linux
DATA_GO_KR_KEY=... npm run watch

# Windows: 사용자 환경 변수에 저장해 두고 Git Bash에서 불러오기
export DATA_GO_KR_KEY=$(powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('DATA_GO_KR_KEY','User')" | tr -d '\r\n')
npm run watch
```

| 환경 변수 | 뜻 |
|---|---|
| `DATA_GO_KR_KEY` | 공공데이터포털 인증키. 특일 정보, 단기예보, 구조동물, 사업자등록 상태조회, 온비드 물건목록에 쓴다(API마다 포털에서 활용신청이 되어 있어야 한다) |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `KAKAO_REST_KEY`, `DART_KEY`, `KOREAEXIM_KEY`, `TMDB_KEY`, `KOBIS_KEY`, `ODSAY_KEY` | 선택. 넣으면 해당 API를 실제 데이터까지 확인하고, 없으면 접속만 확인한다 |
| `ALADIN_TTB_KEY` | 등록부의 알라딘 항목이 쓰는 자리. 알라딘 Open API는 종료돼 넣을 필요가 없다(워크플로에도 넣지 않았다) |
| `SITE_URL` | 선택. 공개 주소(예: `https://<사용자>.github.io/<저장소>`). 피드의 링크를 절대 주소로 만든다. GitHub Actions에서는 자동으로 들어간다 |
| `API_WATCH_DATA_DIR`, `API_WATCH_SITE_DIR` | 선택. 시험 삼아 돌릴 때 `data/`, `site/` 대신 쓸 폴더 |

## 만들어지는 것

| 경로 | 내용 |
|---|---|
| `site/index.html` | 상태판. API마다 `#<id>` 앵커가 있다 |
| `site/api/<id>.html` | API별 페이지 (점검 항목, 최근 결과, 감지된 변경) |
| `site/posts/<글>.html` | `content/posts/*.md`로 쓴 글 |
| `site/feed.xml` | 변경·장애·종료 Atom 피드. RSS 리더에 등록해 구독한다 |
| `site/status.json` | 같은 내용의 JSON |

## API id 규칙 (다른 사이트에서 링크하기)

`apis.json`의 `id`가 주소가 된다. **한 번 정한 id는 바꾸지 않는다.** 바꾸면 밖에서 건 링크가 끊긴다.

- 소문자, 숫자, 하이픈만 쓴다 (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`). 테스트가 형식과 중복을 검사한다.
- 공공데이터포털 API는 `datagokr-<주제>`로 짓고, `portalId`에 포털 데이터 번호를 적는다. 포털 번호로 찾고 싶으면 `status.json`의 `apis[].portalId`를 본다.
- 그 밖의 API는 제공처 이름을 쓴다 (`naver-shopping`, `kakao-local`, `aladin`).
- API가 종료돼도 항목은 지우지 않고 `lifecycle`을 `ended`로 바꾼다. 링크가 계속 살아 있어야 한다.

링크 모양:

```
https://<사용자>.github.io/<저장소>/#<id>              상태판의 해당 줄
https://<사용자>.github.io/<저장소>/api/<id>.html      API별 페이지
https://<사용자>.github.io/<저장소>/status.json        apis[].id 로 찾는다
```

public-api-gallery와 맞춘 공공데이터포털 API:

| id | API | 포털 번호 |
|---|---|---|
| `datagokr-holiday` | 한국천문연구원 특일 정보 (공휴일) | 15012690 |
| `datagokr-weather-short` | 기상청 단기예보 조회 | 15084084 |
| `datagokr-animal` | 구조동물 조회 (유기동물 공고) | 15098931 |
| `datagokr-nts-status` | 국세청 사업자등록 상태조회 | 15081808 |
| `datagokr-onbid` | 온비드 부동산 물건목록 (공매 물건) | 15157207 |

## 무엇을 감지하나

| 이벤트 | 뜻 |
|---|---|
| 응답 없음 / 복구 | 두 번 연속 응답을 못 받음 / 다시 받음 |
| 상태 코드 변경 | HTTP 상태가 바뀌어 같은 새 코드가 두 번 연속 돌아옴 (예: 200 → 404) |
| 오류 응답 / 정상 응답 복구 | 키를 넣어 호출했는데 오류가 두 번 연속 돌아옴 (예: 등록되지 않은 키, 서비스 폐기) / 다시 정상 |
| 응답 구조 변경 | 필드가 생김, 점검에서 처음 빠진 뒤 72시간 넘게 계속 안 보임, 타입이 바뀜 |
| 문서 수정 | 공공데이터포털 상세 페이지의 수정일이 바뀜 |
| 종료 문구 | 응답 본문에 "서비스 종료" 같은 문구가 나타남 |

새 프로브는 첫 실행에서 기준만 잡고, 두 번째 실행부터 차이를 이벤트로 남긴다(종료 문구는 처음 봐도 남긴다).

한 번만 튄 것은 알리지 않는다. 응답 없음, 상태 코드 변경, 오류 응답은 두 번 연속일 때만 이벤트가 된다(6시간 간격이면 최대 6시간 늦게 알린다). 상태판에는 첫 번째부터 그대로 보인다. 점검을 며칠 쉬었다 다시 돌려도, 쉰 기간은 "필드가 안 보인 시간"에 넣지 않는다.

피드(`feed.xml`)에는 위 이벤트와 함께, `apis.json`에 날짜(`endedAt`, `changedAt`)와 `note`를 적어 둔 종료·이전·조건 변경, 그리고 새 글이 실린다.

## 상태와 확인 수준

| 상태 | 뜻 |
|---|---|
| 정상 | 실제 데이터를 받았다 |
| 접속 확인 | 키 없이 호출해 인증 오류가 돌아왔다. 서버가 살아 있는지만 안다 |
| 오류 응답 | 키를 넣어 호출했는데 오류가 돌아왔다 |
| 키 없음 | 키가 꼭 필요한 API인데 환경 변수가 없어 호출하지 않았다 |
| 서버 오류 / 응답 없음 | 5xx가 돌아왔다 / 두 번 연속 응답을 못 받았다 |
| 종료 | 종료된 API (`lifecycle: ended` 또는 응답에 종료 문구) |

"접속 확인"으로는 API가 종료됐는지 알 수 없는 경우가 있다. 네이버 쇼핑 검색 API는 종료됐지만 키 없이 호출하면 다른 검색 API와 똑같은 인증 오류가 돌아온다.

## 키를 남기지 않는 방법

키는 환경 변수로만 받고, `data/`, `site/`, 로그 어디에도 쓰지 않는다.

- 응답 본문을 읽자마자 키 값을 지운다. 원문, URL 인코딩, 엄격 인코딩, 이중 인코딩, 소문자 `%xx`, 디코딩한 모양을 모두 `***`로 바꾼다 (`src/redact.js`).
- 값을 몰라도 `serviceKey=***`처럼 질의의 키 자리는 가린다 (`serviceKey`, `authkey`, `crtfc_key`, `api_key`, `apiKey`, `ttbkey`, `confmKey`).
- 연결 실패 사유는 오류 코드만 남긴다. 호출 주소는 기록하지 않는다.
- 파일에 쓰기 직전과 로그를 찍기 직전에 한 번 더 지운다.
- `data/`에는 상태 코드, 응답 시간, 필드 이름과 타입만 쌓인다. 응답의 값은 저장하지 않는다.
- `test/leak.test.js`가 `data/`, `site/`, `content/`에서 가려지지 않은 키 질의, 키처럼 보이는 문자열(64자리 16진수, 80자 이상 Base64), 환경 변수에 있는 키 값을 찾으면 실패한다. GitHub Actions는 이 검사를 통과해야 커밋하고 배포한다.

## API 추가

`apis.json`에 항목을 추가한다.

```json
{
  "id": "datagokr-example",
  "portalId": 15000000,
  "name": "예시 API",
  "provider": "제공 기관",
  "category": "공공",
  "docs": "https://www.data.go.kr/data/15000000/openapi.do",
  "lifecycle": "active",
  "probes": [
    { "id": "data", "kind": "api", "depth": "full", "requireKey": true, "url": "https://apis.data.go.kr/0000000/Example/getList?serviceKey=${DATA_GO_KR_KEY}&pageNo=1&numOfRows=1&_type=json&date=${TODAY}", "expect": "\"resultCode\"\\s*:\\s*\"?0+\"?[,}]" },
    { "id": "doc", "kind": "page", "url": "https://www.data.go.kr/data/15000000/openapi.do", "pattern": "\"dateModified\":\"([0-9-]+)\"" }
  ]
}
```

- `kind`: `api`는 응답 구조를 비교하고, `page`는 `pattern`으로 뽑은 값의 변화를 본다.
- `depth`: 정상 데이터가 오면 `full`, 키 없이 인증 오류만 보면 `gateway`.
- `${이름}`: 환경 변수로 채운다. `${TODAY}`, `${YESTERDAY}`(한국 시간 yyyymmdd), `${YEAR}`는 날짜로 채운다.
- `requireKey`: 참이면 키가 없을 때 호출하지 않고 "키 없음"으로 표시한다. 없으면 빈 값으로 호출해 접속만 확인한다(헤더는 보내지 않는다).
- `expect`: 정상 응답 본문에 반드시 있어야 하는 정규식. 없으면 "오류 응답"으로 본다. 공공데이터포털은 오류도 HTTP 200으로 주는 경우가 있어 필요하다.
- `method`, `body`: POST로 JSON을 보내야 할 때 쓴다.
- `lifecycle`: `active`, `moved`(이전), `ended`(종료). `note`와 `source`(공식 공지 주소)를 적으면 상태판의 "알려진 종료·이전·조건 변경"에 나온다. `endedAt`이나 `changedAt`(yyyy-mm-dd)을 적으면 피드에도 실린다.

## 글 쓰기

`content/posts/<이름>.md`를 만들면 `site/posts/<이름>.html`이 생기고 상태판과 피드에 실린다. 맨 위에 머리말을 적는다.

```
---
title: 글 제목
date: 2026-12-11
description: 검색 결과에 보일 한두 문장
---
```

지원하는 문법: 제목(`#`~`####`), 문단, 목록(`-`, `1.`), 표, 인용(`>`), 링크, `**굵게**`, `` `코드` ``. 목록 안의 목록과 그림은 지원하지 않는다.

## 파일

| 경로 | 내용 |
|---|---|
| `apis.json` | 점검 대상 등록부 |
| `content/posts/` | 글 원본 (마크다운) |
| `src/check.js` | 프로브 실행, 상태 비교, 이벤트 기록 |
| `src/probe.js` | 프로브 하나 호출 (키 채우기, 건너뛰기, 오류 판정) |
| `src/evaluate.js` | 이전 상태와 이번 결과로 이벤트 판정 |
| `src/fingerprint.js` | 응답에서 구조만 뽑아 비교 |
| `src/redact.js` | 키 지우기와 유출 검사 |
| `src/build.js`, `src/render.js` | 사이트 생성 |
| `src/feed.js` | Atom 피드 생성 |
| `src/markdown.js` | 글을 HTML로 바꾸는 작은 변환기 |
| `data/state.json` | 프로브별 현재 상태와 누적 구조 |
| `data/events.json` | 감지된 변경 (최신순, 최대 2,000건) |
| `data/history.jsonl` | 점검 기록 (90일 보관, 가동률 계산용) |
| `.github/workflows/watch.yml` | 6시간마다 점검 → 사이트 생성 → 유출 검사 → 기록 커밋 → Pages 배포 |

## GitHub에 올리는 방법

아래는 직접 해야 하는 일이다. 한 번만 하면 된다.

### 0. 올리기 전에

1. `LICENSE` 첫머리의 `<YOUR NAME>`을 공개해도 되는 이름(또는 GitHub 아이디)으로 바꾼다.
2. `npm test`가 통과하는지 본다. 키 유출 검사가 들어 있다.
3. `site/`, `CLAUDE.md`, `사용자_문서/`, `작업자(AI)_문서/`는 `.gitignore`에 있어 올라가지 않는다. `data/`는 올린다(다음 점검이 이전 상태와 비교해야 한다).

### 1. 저장소 만들기

1. GitHub에서 **New repository**를 누른다. 이름은 `api-watch`, **Public**, README·.gitignore·License는 추가하지 않는다(이미 있다).
2. 이 폴더(`api-watch/`)에서 다음을 실행한다. 상위 폴더가 아니라 반드시 이 폴더에서 한다.

```bash
git init -b main
git add .
git status          # site/, CLAUDE.md, 사용자_문서/, .env 가 목록에 없는지 확인
git commit -m "첫 공개"
git remote add origin https://github.com/<사용자>/api-watch.git
git push -u origin main
```

### 2. 키를 저장소 시크릿으로 등록

1. 저장소 **Settings → Secrets and variables → Actions → New repository secret**
2. Name: `DATA_GO_KR_KEY`, Secret: 공공데이터포털 일반 인증키 (Encoding·Decoding 어느 쪽이든 된다)
3. 다른 키(`NAVER_CLIENT_ID` 등)는 선택이다. 등록하지 않아도 된다.

시크릿을 등록하지 않으면 공공데이터포털 API 5개는 "키 없음"으로 표시되고 나머지는 그대로 돈다.

### 3. Pages 켜기

1. 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 바꾼다.
2. **Actions** 탭에서 `watch` 워크플로를 고르고 **Run workflow**를 눌러 한 번 돌린다. (탭에 "Workflows aren't being run" 안내가 보이면 먼저 켠다.)
3. 끝나면 `https://<사용자>.github.io/api-watch/`에 상태판이 뜬다. `feed.xml`과 `posts/2026-ended-apis.html`도 열어 본다.

워크플로가 `data/`를 커밋하다 권한 오류(403)로 실패하면 **Settings → Actions → General → Workflow permissions**가 조직 정책으로 막혀 있는지 본다. 워크플로 파일에 `contents: write`를 적어 두었으므로 보통은 바꿀 것이 없다.

### 4. 올린 뒤 확인할 것

- 첫 실행 로그의 "점검" 단계에 `키 없음 0개`가 찍히는지 (시크릿이 제대로 들어갔는지)
- "키 유출 검사" 단계가 통과했는지
- 6시간 뒤 예약 실행이 돌았는지. GitHub의 예약 실행은 몇 분에서 몇십 분 늦게 시작될 수 있다.
- 공개 저장소에 60일 동안 활동이 없으면 GitHub이 예약 실행을 끈다. 이 워크플로는 실행할 때마다 `data/`를 커밋하므로 보통은 해당하지 않지만, 꺼졌다는 메일을 받으면 Actions 탭에서 다시 켠다.

### 점검 기록을 커밋으로 남기는 이유

다음 점검이 이전 상태(`data/state.json`)와 비교해야 변경을 감지할 수 있고, 가동률은 `data/history.jsonl`에서 계산한다. 아티팩트로 저장하면 최대 90일 뒤 지워지고 다른 실행에서 꺼내 쓰기가 번거롭다. 커밋으로 남기면 저장소 이력이 곧 변경 이력이 된다. 대신 하루 4번 커밋이 쌓인다. 기록에는 상태 코드·응답 시간·필드 이름만 들어가고, 커밋 전에 키 유출 검사를 거친다.

## 확인한 것 (2026-12-21)

- `node --test` 52개 통과. 키를 환경 변수에 넣은 상태에서도 유출 검사 통과(`data/`, `site/`, `content/`에 키 값의 어떤 모양도 없음).
- 키를 넣고 실제 점검(2026-12-21 새벽, `data/`의 복사본에서 실행): 프로브 35개가 모두 응답했다. 특일 정보, 단기예보, 구조동물, 온비드 물건목록은 HTTP 200과 실제 데이터로 확인됨.
- 국세청 사업자등록 상태조회는 한국 시간 새벽 3~4시대에 실패한다. 2026-12-11 새벽 4시쯤에는 15초 제한 시간 초과와 HTTP 503이, 2026-12-21 03:48과 03:56에는 HTTP 503 `API 서버 오류가 발생하였습니다.`가 돌아왔다. 2026-12-21 04:36과 2026-12-11 오후 4시에는 HTTP 200으로 정상 응답했고 `expect` 기준(`"status_code": "OK"`)도 통과했다. 원본 쪽 새벽 점검 시간으로 보이지만 공지는 찾지 못했다. 예약 실행 시각을 이 시간대 밖으로 옮겼다.
- 한 번만 튄 실패가 이벤트가 되지 않는 것: 하루 네 번 중 한 번 실패하는 경우를 테스트로 확인. 실제 점검에서도 503을 처음 본 실행은 이벤트를 내지 않았고, 바로 이어 한 번 더 돌려 두 번 연속이 되자 이벤트가 났다.
- 점검을 10일 쉰 뒤 첫 점검에서 선택 필드가 빠져도 삭제 이벤트가 나지 않는 것(테스트).
- 키 없이 실행: 공공데이터포털 API 5개가 "키 없음"으로 표시되고 호출되지 않음(2026-12-11).
- 브라우저(Chrome)로 상태판, API별 페이지, 글을 열어 확인: 화면이 깨지지 않고, 내부 링크와 `#<id>` 앵커가 모두 열린다. 폭 390px에서도 페이지가 옆으로 넘치지 않는다(표는 표 안에서 좌우로 민다).
- `feed.xml`이 XML로 읽힌다(브라우저 해석기).
- 글과 등록부의 외부 링크 42개 중 41개가 열린다. SEC 문서 페이지는 자동 요청에 403을 준다(브라우저로는 열어 보지 않았다).
- 워크플로 YAML은 `test/workflow.test.js`의 작은 해석기로 구조(트리거, 권한, 단계 순서, 시크릿 사용)를 확인.
- 글 "2026년에 종료·변경된 한국 공개 API 정리"의 모든 항목을 공식 공지·약관·포털 설명에서 직접 확인(2026-12-11). 2026-12-21에 공지 9곳을 다시 받아 인용한 문장과 날짜가 그대로인 것을 확인했다.
- 저장소에 올라갈 파일: 이 폴더의 복사본에서 `git init`, `git add .`를 해 보니 `site/`, `CLAUDE.md`, `사용자_문서/`는 목록에 없었다. 그 복사본을 새로 복제해 워크플로의 단계(테스트, 점검, 사이트 생성, 유출 검사, `git add data`)를 키 없이 차례로 돌려 모두 통과했다.
- 2026-12-21에 GitHub에 올렸다(저장소 `gks930620/api-watch`, 상태판 <https://gks930620.github.io/api-watch/>). 첫 워크플로 실행에서 테스트, 점검, 사이트 생성, 키 유출 검사, 점검 기록 커밋, Pages 배포가 모두 성공했다. 상태판, `feed.xml`(링크가 절대 주소), `status.json`, 글이 공개 주소에서 열린다. 이 실행은 시크릿을 등록하기 전이라 공공데이터포털 API는 "키 없음"이었다.
- GitHub 서버(해외)에서 돈 첫 실행에서 키 없이 부르는 API 25개의 상태 코드가 집에서 돌린 것과 같았다. 막힌 곳은 없었다.
- 워크플로가 쓰는 액션을 2026-12-21의 최신 주 버전으로 올렸다(checkout v7, setup-node v7, configure-pages v6, upload-pages-artifact v5, deploy-pages v5). 예전 버전은 Node 20으로 도는 것이었다. 각 주 버전의 변경 내역을 읽었고 이 워크플로에 걸리는 것은 없었다.

## 확인 못 한 것

- 시크릿 `DATA_GO_KR_KEY`를 등록한 뒤의 실행. 공공데이터포털 API 5개가 해외 서버에서 막히는지는 그때 알 수 있다.
- 예약 실행이 제시간에 도는지. 손으로 올린 첫 실행만 봤다. `actions/configure-pages`가 주소를 읽지 못하면 `https://<사용자>.github.io/<저장소>`를 기본값으로 쓰게 해 두었다(사용자 지정 도메인을 쓰면 `SITE_URL`을 직접 넣어야 한다).
- 국세청 상태조회의 새벽 실패가 매일 있는 일인지, 몇 시부터 몇 시까지인지. 이틀 치만 봤다.
- 온비드·단기예보의 오류 응답이 `expect`에 제대로 걸리는지는 실제 오류로 확인하지 못했다(로컬 서버 테스트만 있음).
- 네이버·카카오 등 선택 키를 넣었을 때의 동작.

## 알려진 한계

- 한 곳(실행한 컴퓨터 또는 GitHub 서버)에서만 점검한다. 그쪽 네트워크 문제도 "응답 없음"으로 기록될 수 있다. GitHub 서버는 해외에 있어 해외 접속을 막는 API는 계속 실패할 수 있다.
- 구조 비교는 필드 이름과 타입만 본다. 값의 의미가 바뀐 것(단위 변경 등)은 잡지 못한다.
- 호출 한도, 약관, 요금 변경은 응답에 드러나지 않아 감지하지 못한다. `apis.json`의 `note`에 직접 적는다.
- 단기예보는 서울 한 격자(60, 127)의 전날 23시 발표분만 받아 본다.
- 예약 실행은 한국 시간 05:23, 11:23, 17:23, 23:23이다. 국세청 상태조회가 새벽 3~4시대에 실패하는 것을 두 번 봐서 그 시간을 피했다. 다른 시간에도 실패한다면 한 번만 튄 것은 이벤트가 되지 않지만 30일 가동률은 그만큼 낮게 나온다.
- 가동률은 "응답이 왔고, 5xx가 아니고, 정상 응답이어야 할 자리에 오류 응답이 온 것도 아니다"를 센다. 키 없이 접속만 확인하는 API는 인증 오류(401 등)가 돌아와도 응답한 것으로 센다. 종료된 API는 가동률을 내지 않는다.

## 남은 일

- 저장소 시크릿에 `DATA_GO_KR_KEY`를 등록하고 워크플로를 한 번 돌려 `키 없음 0개`인지, 공공데이터포털 API가 해외 서버에서 막히지 않는지 본다.
- 국세청 상태조회가 옮긴 예약 시각(한국 시간 05:23, 23:23 포함)에도 실패하는지 며칠 기록으로 확인한다.
- public-api-gallery에서 `#<id>` 또는 `api/<id>.html`로 링크를 건다.
- 이메일 구독은 넣지 않았다. 필요하면 RSS를 메일로 바꿔 주는 외부 서비스를 붙인다.

## 라이선스

MIT. `LICENSE` 참고.

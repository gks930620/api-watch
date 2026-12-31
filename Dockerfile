# Railway 배포용. total_module 저장소 안에서 이 폴더를 Root Directory 로 잡아 쓴다.
# 저장해 둔 응답(data/)으로 사이트를 만들고 정적 서버로 보여 준다. 원본 API를 부르지 않으므로 키가 필요 없다.
FROM node:22-slim
WORKDIR /app

COPY package.json site.config.json ./
COPY src ./src
COPY apis ./apis
COPY auto ./auto
COPY content ./content
COPY watch ./watch
COPY data ./data

# 공개 주소. Railway 서비스 변수 SITE_URL 이 있으면 sitemap 과 피드의 절대 주소를 만든다.
ARG SITE_URL=""
ENV SITE_URL=${SITE_URL}

# 사이트를 만들고, 키가 새지 않았는지 검사한다. 검사에 걸리면 배포가 멈춘다.
RUN node src/build.js && node src/check-leak.js

ENV HOST=0.0.0.0
EXPOSE 8080
CMD ["node", "src/serve.js"]

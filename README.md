# 도란도란 전화

아이가 이야기 속 친구(인어 마리, 펭귄 송이, 꼬마 상어 파랑이)와 말로 통화하는 웹페이지입니다.
친구는 쉬운 말로 대답하고, 이야기 사이사이에 좋은 습관을 들려줍니다.

## 쓰는 법

- 안드로이드는 크롬, 아이폰은 사파리에서 엽니다. 메신저 안에서 열면 마이크가 동작하지 않습니다.
- `보호자 설정`에서 아이 이름과 나이, 오늘 들려줄 이야기, 통화 시간을 정합니다.
- AI 통화를 켜려면 `보호자 설정`에 OpenAI API 키를 넣고 `연결 확인`을 누릅니다. 친구가 사람 같은 목소리로 바로 듣고 대답합니다(OpenAI 실시간 음성). 키는 ChatGPT와 같은 계정으로 platform.openai.com에서 만들고, 쓴 만큼 요금이 나옵니다.
- 키는 그 기기의 브라우저에만 저장되고, 이 저장소에는 들어 있지 않습니다.
- 키가 없으면 미리 준비된 말과 기기 목소리로만 통화합니다.
- `다른 방법으로 연결하기`를 펴면 Claude API 키(대화)와 ElevenLabs API 키(목소리)를 대신 쓸 수 있습니다. OpenAI 키가 있으면 그쪽이 먼저 쓰입니다.

## 고치는 법

`index.html`은 만들어진 결과물이라 직접 고치지 않습니다.

```
npm install
npm run build
```

주소(https://woda2.github.io/doran-call/)는 `gh-pages` 브랜치를 보여 줍니다. 고친 뒤에는 두 브랜치에 같이 올립니다.

```
git push origin main main:gh-pages
```

- `src/artifact.html`: 화면, 그림, 얼굴 표정과 입 모양
- `src/standalone.js`: 듣기, 말하기(기기 목소리와 AI 목소리), 통화 흐름, 친구의 말투 규칙
- `src/realtime.js`: OpenAI 실시간 음성 통화(WebRTC)
- `src/brain.js`: Claude API 연결

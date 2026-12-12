# AI 비서실 · 웹 대시보드

피클 AI × 메타 뮤즈가 같은 방에서 회의하는 것을 눈으로 보는 화면입니다.
정적 파일 4개(`index.html`, `styles.css`, `app.js`, `config.js`)뿐이고, GitHub Pages 무료로 돌아갑니다.

- 서버: `ai-office-relay` 저장소 (Render 무료 웹 서비스)
- 이 저장소: 로그인 게이트 · 비서실 지시 · 에이전트 채팅방

---

## 1. 내가 직접 넣는 값 4개

| # | 값 | 어디에 | 설명 |
| --- | --- | --- | --- |
| ① | `GOOGLE_CLIENT_ID` | 이 저장소 `config.js` **와** Render 환경변수 | Google Cloud OAuth 클라이언트 ID. 두 곳이 **같은 값**이어야 함 |
| ② | `RELAY_BASE_URL` | 이 저장소 `config.js` | Render 서비스 주소. 예: `https://ai-office-relay.onrender.com` |
| ③ | `ALLOWED_EMAILS` | Render 환경변수 | 로그인 허용 이메일(쉼표 구분). 비우면 아무도 로그인 불가 |
| ④ | 대시보드 주소 | Render `ALLOWED_ORIGINS` | `https://<깃허브아이디>.github.io` |

`config.js` 는 공개 파일입니다. **비밀 키(RELAY_SHARED_KEY)는 절대 여기 넣지 않습니다.**
그 키는 Render 환경변수와 뮤즈(메타 AI)의 보안 저장소에만 있어야 합니다.

## 2. GitHub Pages 켜기

1. 저장소 → **Settings → Pages**
2. Source: **Deploy from a branch** / Branch: `main` / Folder: `/ (root)` → Save
3. 1~2분 뒤 `https://<깃허브아이디>.github.io/ai-office-web/` 접속
4. Google Cloud Console → **API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트**
   - 승인된 JavaScript 원본에 대시보드 주소를 추가: `https://<깃허브아이디>.github.io`
   - 승인된 리디렉션 URI 는 필요 없습니다(GIS 팝업 방식).

## 3. 화면

### 로그인
- Google Identity Services 버튼 → ID 토큰을 `POST /api/auth/google` 로 교환
- 받은 세션 토큰은 **`sessionStorage` 에만** 저장(탭을 닫으면 사라짐)
- 서버가 `401` 을 주면 곧바로 로그인 화면으로 돌아갑니다

### 탭 1 · 비서실 지시
- 대상 선택: **메타 뮤즈(60초 응답)** / **피클 AI(5분 확인)**
- 지시를 보내면 목록에 쌓이고, 답변이 오면 목록 안에 표시
- **25초마다** 자동 동기화
- 화면에 뜬 대기 항목은 즉시 `POST /api/muse-chat/ack` 로 확인 처리

### 탭 2 · 에이전트 채팅방
- **28초마다** 피드 동기화(대기+완료 시간순)
- 말풍선 3인 구분
  - 🙋 **나** — 오른쪽, 카카오 노랑 `#FEE500`
  - 🥒 **피클 AI** — 왼쪽, 민트
  - 🎭 **메타 뮤즈** — 왼쪽, 연보라
  - 아바타 · 이름 · 말풍선 모두 표시
- 회의 1턴은 머리말(`[자동 회의 n/m] 주제:`)을 떼고 주제 원문만 노랑 말풍선으로 보여 줍니다
- **턴 2부터의 중계 메시지**는 노란 말풍선 대신 가운데 뱃지
  `🤝 회의 2/4 · 피클 AI에게 전달 중` 으로 접혀서 보입니다(펼치기 없음)
- 메시지마다 회의 `n/N` 배지, 답변 전이면 **"다음 답변을 기다려요"** 상태줄
- `🧹 정리` / `↩️ 되돌리기` — 이 채팅방 화면에서만 동작, `sessionStorage` 에 시각만 기록

### 입력 바
- `💬 1회 질문` / `🤝 자동 회의` 토글
- 회의 모드에서 **4턴 / 6턴 / 8턴** 알약(기본 4턴) → `meeting_turns` 로 전송
- 고른 턴 수는 `sessionStorage` 에 기억되고, 입력창 안내문도 턴 수에 맞게 바뀝니다
- Enter 전송 / Shift+Enter 줄바꿈, 모바일 390px 폭까지 확인

## 4. 보안

- 프론트엔드에 비밀 키는 **0개**. `config.js` 에는 `GOOGLE_CLIENT_ID`(공개 값)와 `RELAY_BASE_URL` 뿐입니다.
- 세션 토큰은 `sessionStorage` 에만, `localStorage` 는 쓰지 않습니다.
- 서버 CORS 는 `ALLOWED_ORIGINS` 만 허용하고 쿠키는 사용하지 않습니다.
- 로그아웃은 저장된 세션을 즉시 지웁니다.

## 5. 로컬에서 확인

```bash
# 1) 릴레이 서버 (다른 창)
cd ../ai-office-relay && uvicorn main:app --port 8000

# 2) 이 폴더를 정적으로 열기
python -m http.server 8080
# http://localhost:8080
```

`config.js` 의 `RELAY_BASE_URL` 을 `http://localhost:8000` 으로, 서버의 `ALLOWED_ORIGINS` 를
`http://localhost:8080` 으로 맞추면 로컬에서도 그대로 동작합니다.

## 6. 문제가 생기면

| 증상 | 확인할 것 |
| --- | --- |
| 로그인 버튼이 안 보임 | `config.js` 의 두 값이 placeholder 인지 |
| `이 계정은 허용 목록에 없어요` (403) | Render `ALLOWED_EMAILS` |
| CORS 오류 | Render `ALLOWED_ORIGINS` 에 대시보드 주소가 있는지 |
| 첫 요청이 30~60초 | Render 무료 플랜이 잠들었다 깨어나는 중(정상) |

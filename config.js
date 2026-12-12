/* ──────────────────────────────────────────────────────────────
   AI 비서실 · 프론트 설정 — 내가 직접 넣는 값 2개
   ※ 이 파일은 공개 저장소에 올라갑니다. 비밀 키는 절대 넣지 마세요.
      - 공유 키(RELAY_SHARED_KEY)는 Render 환경변수와 뮤즈의 보안 저장소에만.
   ────────────────────────────────────────────────────────────── */
window.AI_OFFICE_CONFIG = {
  // ① Google OAuth 클라이언트 ID
  //    예) 1234567890-abcdef.apps.googleusercontent.com
  //    ★ Render 서버의 GOOGLE_CLIENT_ID 환경변수와 반드시 같은 값
  GOOGLE_CLIENT_ID: "284685646768-lhgen4gcchgaq1gse6bqehaoc5o1v24o.apps.googleusercontent.com",

  // ② Render 웹 서비스 주소 (끝에 / 없이)
  //    예) https://ai-office-relay.onrender.com
  RELAY_BASE_URL: "https://ai-office-relay-qpec.onrender.com"
};

// 로그인 시도 제한: 같은 이메일로 WINDOW 안에 LIMIT 번 틀리면 WINDOW 동안 로그인을 막는다.
// 비밀번호 무차별 대입을 늦추기 위한 것. 성공하면 기록을 지운다.
import { ApiError } from "./errors.js";

export function createLoginThrottle(db, { limit = 5, windowMs = 10 * 60 * 1000, clock = () => Date.now() } = {}) {
  const since = () => new Date(clock() - windowMs).toISOString();
  return {
    check(email) {
      const n = db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE email = ? AND created_at > ?").get(email, since()).n;
      if (n >= limit)
        throw new ApiError(429, "TOO_MANY_ATTEMPTS", `로그인에 ${limit}번 실패했습니다. 10분 뒤에 다시 시도하세요.`);
    },
    fail(email) {
      db.prepare("INSERT INTO login_failures(email, created_at) VALUES (?, ?)").run(email, new Date(clock()).toISOString());
    },
    succeed(email) {
      db.prepare("DELETE FROM login_failures WHERE email = ?").run(email);
    },
  };
}

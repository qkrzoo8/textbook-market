// 같은 등록 요청이 네트워크 재전송·버튼 연타로 두 번 오면 처음 결과를 그대로 돌려준다.
// 클라이언트는 폼 제출마다 Idempotency-Key 헤더(UUID)를 보낸다. 헤더가 없으면 그냥 실행한다.
import { ApiError } from "./errors.js";
import { now } from "./db.js";

export function createIdempotency(db) {
  const find = db.prepare("SELECT * FROM idempotency_keys WHERE user_id = ? AND key = ?");
  const save = db.prepare(
    "INSERT INTO idempotency_keys(user_id,key,scope,status_code,body,created_at) VALUES (?,?,?,?,?,?)",
  );
  return function idempotent(req, res, user, scope, run) {
    const key = req.get("Idempotency-Key");
    if (!key) {
      const { status, body } = run();
      return res.status(status).json(body);
    }
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) throw new ApiError(400, "BAD_INPUT", "Idempotency-Key 형식이 올바르지 않습니다.");
    const prev = find.get(user.id, key);
    if (prev) {
      if (prev.scope !== scope) throw new ApiError(422, "IDEMPOTENCY_MISMATCH", "다른 요청에 이미 사용된 키입니다.");
      return res.status(prev.status_code).set("Idempotent-Replayed", "true").json(JSON.parse(prev.body));
    }
    const { status, body } = run();
    save.run(user.id, key, scope, status, JSON.stringify(body), now());
    return res.status(status).json(body);
  };
}

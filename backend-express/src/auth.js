// JWT 발급·검증: 과제 2의 issueToken / currentUserId 를 재사용하고,
// 사용자 조회를 DB 저장소로 바꾸고 역할(role) 검사를 추가했다.
import jwt from "jsonwebtoken";
import { ApiError } from "./errors.js";

export function createAuth({ users, secretHex = process.env.JWT_SECRET ?? "", ttl = Number(process.env.TOKEN_TTL ?? 7200) }) {
  if (!/^[0-9a-fA-F]{64}$/.test(secretHex)) throw new Error("JWT_SECRET은 64자리 16진수여야 합니다.");
  if (!Number.isSafeInteger(ttl) || ttl <= 0) throw new Error("TOKEN_TTL은 양의 정수여야 합니다.");
  const secret = Buffer.from(secretHex, "hex");
  const issuer = process.env.JWT_ISSUER || "webservice-class";
  const audience = process.env.JWT_AUDIENCE || "textbook-market";

  function issueToken(user) {
    return jwt.sign({ sub: String(user.id) }, secret, { algorithm: "HS256", expiresIn: ttl, issuer, audience });
  }

  // 인증이 필요한 API 에서 호출: 토큰을 검증하고 현재 사용자(역할 포함)를 돌려준다
  function currentUser(req) {
    const authorization = req.headers.authorization;
    if (!authorization || !/^Bearer [^\s]+$/i.test(authorization))
      throw new ApiError(401, "TOKEN_REQUIRED", "로그인이 필요합니다.");
    let payload;
    try {
      payload = jwt.verify(authorization.split(" ")[1], secret, { algorithms: ["HS256"], issuer, audience });
    } catch (error) {
      if (error.name === "TokenExpiredError")
        throw new ApiError(401, "TOKEN_EXPIRED", "로그인이 만료되었습니다. 다시 로그인하세요.");
      throw new ApiError(401, "INVALID_TOKEN", "유효하지 않은 토큰입니다.");
    }
    if (!payload || typeof payload.sub !== "string" || !/^[1-9]\d*$/.test(payload.sub))
      throw new ApiError(401, "INVALID_TOKEN", "토큰 정보가 올바르지 않습니다.");
    const user = users.findPublic(Number(payload.sub));
    if (!user) throw new ApiError(401, "INVALID_TOKEN", "존재하지 않는 사용자입니다.");
    // 정지된 계정은 토큰이 남아 있어도 아무 작업도 할 수 없다
    if (user.suspended) throw new ApiError(403, "ACCOUNT_SUSPENDED", "이용이 정지된 계정입니다. 관리자에게 문의하세요.");
    return user;
  }

  // 로그인은 선택: 토큰이 있으면 검증하고, 없으면 null
  function optionalUser(req) {
    return req.headers.authorization ? currentUser(req) : null;
  }

  function requireAdmin(user) {
    if (user.role !== "ADMIN") throw new ApiError(403, "FORBIDDEN", "관리자만 할 수 있습니다.");
  }

  return { issueToken, currentUser, optionalUser, requireAdmin, ttl };
}

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, PASSWORD } from "./helpers.js";

let t;
before(async () => (t = await startServer()));
after(() => t.close());

test("회원가입: 비밀번호는 평문이 아닌 scrypt 해시로 저장된다", async () => {
  const { user } = await t.signup("hash@test.kr", "해시");
  const row = t.db.prepare("SELECT password_hash, password_salt FROM users WHERE id = ?").get(user.id);
  assert.notEqual(Buffer.from(row.password_hash).toString(), PASSWORD);
  assert.equal(Buffer.from(row.password_hash).length, 32);
  assert.equal(Buffer.from(row.password_salt).length, 16);
  assert.equal(user.role, "USER");
  assert.equal(user.password_hash, undefined);
});

test("회원가입: 같은 이메일(대소문자 무시)로 두 번 가입하면 409", async () => {
  await t.signup("dup@test.kr");
  const r = await t.call("POST", "/auth/signup", { body: { email: "DUP@test.kr", name: "중복", password: PASSWORD } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "EMAIL_TAKEN");
  assert.equal(t.count("SELECT COUNT(*) AS n FROM users WHERE email = 'dup@test.kr'"), 1);
});

test("회원가입: 짧은 비밀번호·잘못된 이메일·추가 필드(role)는 400", async () => {
  for (const body of [
    { email: "a@test.kr", name: "에이", password: "short" },
    { email: "not-an-email", name: "에이", password: PASSWORD },
    { email: "b@test.kr", name: "비", password: PASSWORD, role: "ADMIN" },
  ]) {
    const r = await t.call("POST", "/auth/signup", { body });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal(t.count("SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN'"), 0);
});

test("로그인: 틀린 비밀번호는 401, 맞으면 토큰 발급", async () => {
  await t.signup("login@test.kr");
  const bad = await t.call("POST", "/auth/login", { body: { email: "login@test.kr", password: "wrong-password" } });
  assert.equal(bad.status, 401);
  const ok = await t.call("POST", "/auth/login", { body: { email: "login@test.kr", password: PASSWORD } });
  assert.equal(ok.status, 200);
  const me = await t.call("GET", "/me", { token: ok.body.accessToken });
  assert.equal(me.body.email, "login@test.kr");
});

test("인증 필요 API: 토큰 없음·변조 토큰은 401", async () => {
  const none = await t.call("POST", "/listings", { body: t.listingInput() });
  assert.equal(none.status, 401);
  const { token } = await t.signup("tamper@test.kr");
  const forged = token.slice(0, -2) + (token.endsWith("A") ? "BB" : "AA");
  const r = await t.call("GET", "/me", { token: forged });
  assert.equal(r.status, 401);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM listings"), 0);
});

test("로그인: 이메일 대소문자·앞뒤 공백은 무시하고, 응답에 비밀번호 정보는 없다", async () => {
  await t.signup("case@test.kr", "대소문자");
  const r = await t.call("POST", "/auth/login", { body: { email: "  CASE@Test.KR ", password: PASSWORD } });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.email, "case@test.kr");
  assert.equal("password_hash" in r.body.user || "passwordHash" in r.body.user, false);
});

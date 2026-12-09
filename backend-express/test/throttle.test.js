// 로그인 시도 제한 (시간은 가짜 시계로 조절)
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, PASSWORD } from "./helpers.js";

let t, now;
beforeEach(async () => {
  now = Date.parse("2026-12-01T00:00:00Z");
  t = await startServer({ clock: () => now });
  await t.signup("me@test.kr");
  await t.signup("other@test.kr");
});
afterEach(() => t.close());

const login = (password, email = "me@test.kr") => t.call("POST", "/auth/login", { body: { email, password } });
const failTimes = async (n, email) => {
  for (let i = 0; i < n; i++) assert.equal((await login("wrong-password", email)).status, 401);
};

test("5번 틀리면 6번째는 맞는 비밀번호여도 429", async () => {
  await failTimes(5);
  const r = await login(PASSWORD);
  assert.equal(r.status, 429);
  assert.equal(r.body.code, "TOO_MANY_ATTEMPTS");
});

test("다른 이메일은 영향을 받지 않는다", async () => {
  await failTimes(5);
  assert.equal((await login(PASSWORD, "other@test.kr")).status, 200);
});

test("10분이 지나면 다시 로그인할 수 있다", async () => {
  await failTimes(5);
  now += 10 * 60 * 1000 + 1;
  assert.equal((await login(PASSWORD)).status, 200);
});

test("성공하면 실패 기록이 지워진다", async () => {
  await failTimes(4);
  assert.equal((await login(PASSWORD)).status, 200);
  await failTimes(4);
  assert.equal((await login(PASSWORD)).status, 200);
});

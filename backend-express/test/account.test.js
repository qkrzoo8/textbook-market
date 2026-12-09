// 내 정보 변경과 로그인 시도 제한
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, PASSWORD } from "./helpers.js";

let t, me;
beforeEach(async () => {
  t = await startServer();
  me = await t.signup("me@test.kr", "원래이름");
});
afterEach(() => t.close());

const login = (password, email = "me@test.kr") => t.call("POST", "/auth/login", { body: { email, password } });

test("이름 변경: 2~20자, 판매글 판매자 이름에도 반영", async () => {
  const l = await t.createListing(me.token);
  const r = await t.call("PATCH", "/me", { token: me.token, body: { name: "새이름" } });
  assert.equal(r.body.name, "새이름");
  assert.equal((await t.call("GET", `/listings/${l.id}`)).body.sellerName, "새이름");
  assert.equal((await t.call("PATCH", "/me", { token: me.token, body: { name: "a" } })).status, 400);
});

test("비밀번호 변경: 현재 비밀번호 확인 후 바뀌고, 새 비밀번호로만 로그인된다", async () => {
  const r = await t.call("POST", "/me/password", { token: me.token, body: { currentPassword: PASSWORD, newPassword: "NewPass!2026" } });
  assert.equal(r.status, 204);
  assert.equal((await login(PASSWORD)).status, 401);
  assert.equal((await login("NewPass!2026")).status, 200);
});

test("비밀번호 변경: 현재 비밀번호가 틀리거나, 같거나, 짧으면 400이고 바뀌지 않는다", async () => {
  for (const body of [
    { currentPassword: "wrong-pass", newPassword: "NewPass!2026" },
    { currentPassword: PASSWORD, newPassword: PASSWORD },
    { currentPassword: PASSWORD, newPassword: "short" },
  ]) {
    assert.equal((await t.call("POST", "/me/password", { token: me.token, body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await login(PASSWORD)).status, 200);
});

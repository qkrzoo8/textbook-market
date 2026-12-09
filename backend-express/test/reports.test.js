// 신고 접수와 관리자 처리
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

let t, admin, seller, user1, user2, listing;
beforeEach(async () => {
  t = await startServer();
  admin = await t.makeAdmin("admin@test.kr");
  seller = await t.signup("seller@test.kr", "판매자");
  user1 = await t.signup("user1@test.kr", "신고자");
  user2 = await t.signup("user2@test.kr", "신고자둘");
  listing = await t.createListing(seller.token);
});
afterEach(() => t.close());

const report = (who, id = listing.id, body = { reason: "FAKE", detail: "사진과 다른 책" }) =>
  t.call("POST", `/listings/${id}/reports`, { token: who.token, body });

test("신고 접수: 로그인 사용자가 신고하면 OPEN 상태로 저장된다", async () => {
  const r = await report(user1);
  assert.equal(r.status, 201);
  assert.equal(r.body.status, "OPEN");
  assert.equal(r.body.reason, "FAKE");
});

test("신고 접수: 로그인하지 않으면 401, 본인 글은 403", async () => {
  assert.equal((await t.call("POST", `/listings/${listing.id}/reports`, { body: { reason: "FAKE" } })).status, 401);
  assert.equal((await report(seller)).status, 403);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM reports"), 0);
});

test("신고 접수: 처리 대기 중에 같은 글을 다시 신고하면 409, 다른 사람은 신고 가능", async () => {
  assert.equal((await report(user1)).status, 201);
  const again = await report(user1);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "DUPLICATE_REPORT");
  assert.equal((await report(user2)).status, 201);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM reports"), 2);
});

test("신고 접수: 잘못된 사유는 400, 없는 글은 404", async () => {
  assert.equal((await report(user1, listing.id, { reason: "BAD" })).status, 400);
  assert.equal((await report(user1, 9999)).status, 404);
});

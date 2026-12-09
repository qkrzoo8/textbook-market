// 신고 접수와 관리자 처리
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";
import { enableFailpoint, clearFailpoints } from "../src/failpoints.js";

let t, admin, seller, user1, user2, listing;
beforeEach(async () => {
  t = await startServer();
  admin = await t.makeAdmin("admin@test.kr");
  seller = await t.signup("seller@test.kr", "판매자");
  user1 = await t.signup("user1@test.kr", "신고자");
  user2 = await t.signup("user2@test.kr", "신고자둘");
  listing = await t.createListing(seller.token);
});
afterEach(() => {
  clearFailpoints();
  return t.close();
});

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

const resolve = (who, id, note = "허위 매물 확인") =>
  t.call("POST", `/admin/reports/${id}/resolve`, { token: who.token, body: { note } });
const dismiss = (who, id) => t.call("POST", `/admin/reports/${id}/dismiss`, { token: who.token, body: { note: "문제 없음" } });

test("신고 처리: 일반 사용자는 신고 목록 조회·처리·기각 모두 403", async () => {
  const r = await report(user1);
  assert.equal((await t.call("GET", "/admin/reports", { token: user1.token })).status, 403);
  assert.equal((await resolve(seller, r.body.id)).status, 403);
  assert.equal((await dismiss(user2, r.body.id)).status, 403);
  assert.equal(t.db.prepare("SELECT status FROM reports WHERE id=?").get(r.body.id).status, "OPEN");
});

test("신고 처리: 관리자가 처리하면 글이 숨겨지고, 같은 글의 다른 신고도 함께 처리된다", async () => {
  const a = await report(user1);
  const b = await report(user2, listing.id, { reason: "SPAM" });
  const res = await resolve(admin, a.body.id);
  assert.equal(res.status, 200);
  assert.equal(res.body.status, "RESOLVED");
  assert.equal(t.db.prepare("SELECT status FROM reports WHERE id=?").get(b.body.id).status, "RESOLVED");
  const l = t.db.prepare("SELECT hidden, hidden_reason FROM listings WHERE id=?").get(listing.id);
  assert.equal(l.hidden, 1);
  assert.match(l.hidden_reason, /허위 매물 확인/);
  assert.equal((await t.call("GET", `/listings/${listing.id}`, { token: user1.token })).status, 404);
});

test("신고 기각: 글은 그대로 공개, 신고자는 다시 신고할 수 있다", async () => {
  const a = await report(user1);
  assert.equal((await dismiss(admin, a.body.id)).body.status, "DISMISSED");
  assert.equal(t.db.prepare("SELECT hidden FROM listings WHERE id=?").get(listing.id).hidden, 0);
  assert.equal((await report(user1)).status, 201);
});

test("종료 상태: 처리·기각된 신고는 다시 처리할 수 없다 (409)", async () => {
  const a = await report(user1);
  await dismiss(admin, a.body.id);
  assert.equal((await resolve(admin, a.body.id)).status, 409);
  assert.equal((await dismiss(admin, a.body.id)).status, 409);
  const b = await report(user2);
  await resolve(admin, b.body.id);
  assert.equal((await dismiss(admin, b.body.id)).status, 409);
});

test("신고 목록: 상태별로 조회하고 대기 중이 먼저 나온다", async () => {
  const a = await report(user1);
  await report(user2);
  await dismiss(admin, a.body.id);
  const open = await t.call("GET", "/admin/reports?status=OPEN", { token: admin.token });
  assert.equal(open.body.length, 1);
  const all = await t.call("GET", "/admin/reports", { token: admin.token });
  assert.deepEqual(all.body.map((r) => r.status), ["OPEN", "DISMISSED"]);
  assert.equal((await t.call("GET", "/admin/reports?status=NOPE", { token: admin.token })).status, 400);
});

test("처리 도중 오류: 신고 상태만 바뀌고 글은 공개로 남는 일이 없다 (롤백)", async () => {
  const a = await report(user1);
  enableFailpoint("report.resolve.afterReportUpdate");
  assert.equal((await resolve(admin, a.body.id)).status, 500);
  assert.equal(t.db.prepare("SELECT status FROM reports WHERE id=?").get(a.body.id).status, "OPEN");
  assert.equal(t.db.prepare("SELECT hidden FROM listings WHERE id=?").get(listing.id).hidden, 0);
});

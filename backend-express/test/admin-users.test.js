// 관리자: 회원 관리와 통계
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, PASSWORD } from "./helpers.js";

let t, admin, seller, buyer;
beforeEach(async () => {
  t = await startServer();
  admin = await t.makeAdmin("admin@test.kr");
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
});
afterEach(() => t.close());

const suspend = (who, id, suspended = true) =>
  t.call("PATCH", `/admin/users/${id}/suspension`, { token: who.token, body: { suspended } });

test("회원 목록·통계·정지는 관리자만 (403)", async () => {
  assert.equal((await t.call("GET", "/admin/users", { token: seller.token })).status, 403);
  assert.equal((await t.call("GET", "/admin/stats", { token: seller.token })).status, 403);
  assert.equal((await suspend(seller, buyer.user.id)).status, 403);
});

test("회원 목록: 검색과 활동 수 집계", async () => {
  await t.createListing(seller.token);
  const r = await t.call("GET", "/admin/users?q=seller", { token: admin.token });
  assert.equal(r.body.length, 1);
  assert.equal(r.body[0].listingCount, 1);
  assert.equal(r.body[0].suspended, false);
});

test("정지: 로그인과 기존 토큰 사용이 모두 막히고, 판매글은 숨김·대기 요청은 취소된다", async () => {
  const mine = await t.createListing(seller.token);
  const other = await t.createListing(buyer.token, { title: "구매자의 책" });
  const req = await t.requestBuy(seller.token, other.id);
  const r = await suspend(admin, seller.user.id);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.canceledRequests, r.body.hiddenListings], [1, 1]);
  assert.equal((await t.call("GET", "/me", { token: seller.token })).status, 403);
  const login = await t.call("POST", "/auth/login", { body: { email: "seller@test.kr", password: PASSWORD } });
  assert.equal(login.status, 403);
  assert.equal(login.body.code, "ACCOUNT_SUSPENDED");
  assert.equal((await t.call("GET", `/listings/${mine.id}`)).status, 404);
  assert.equal(t.db.prepare("SELECT status FROM purchase_requests WHERE id=?").get(req.body.id).status, "CANCELED");
});

test("정지 해제하면 다시 로그인할 수 있고 알림을 받는다", async () => {
  await suspend(admin, buyer.user.id);
  assert.equal((await suspend(admin, buyer.user.id, false)).status, 200);
  const login = await t.call("POST", "/auth/login", { body: { email: "buyer@test.kr", password: PASSWORD } });
  assert.equal(login.status, 200);
  const n = (await t.call("GET", "/me/notifications", { token: login.body.accessToken })).body;
  assert.equal(n[0].type, "UNSUSPENDED");
});

test("자기 자신·다른 관리자는 정지할 수 없고, 같은 상태로는 409", async () => {
  const admin2 = await t.makeAdmin("admin2@test.kr");
  assert.equal((await suspend(admin, admin.user.id)).status, 409);
  assert.equal((await suspend(admin, admin2.user.id)).status, 409);
  assert.equal((await suspend(admin, buyer.user.id, false)).status, 409);
  await suspend(admin, buyer.user.id);
  assert.equal((await suspend(admin, buyer.user.id)).status, 409);
});

test("통계: 상태별 판매글 수, 대기 신고 수, 최근 7일 거래 완료", async () => {
  const l = await t.createListing(seller.token);
  await t.createListing(seller.token, { title: "두 번째" });
  const r = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  await t.call("POST", `/listings/${l.id}/complete`, { token: seller.token });
  const s = (await t.call("GET", "/admin/stats", { token: admin.token })).body;
  assert.equal(s.users, 3);
  assert.deepEqual(s.listings, { ON_SALE: 1, SOLD: 1 });
  assert.equal(s.completedLast7Days, 1);
  assert.equal(s.openReports, 0);
  assert.equal(s.topColleges[0].name, "공과대학");
});

test("회원 검색: 이메일의 _ 를 와일드카드가 아닌 글자로 찾는다", async () => {
  await t.signup("kim_lee@test.kr", "밑줄");
  await t.signup("kimxlee@test.kr", "엑스");
  const r = await t.call("GET", `/admin/users?q=${encodeURIComponent("kim_")}`, { token: admin.token });
  assert.deepEqual(r.body.map((u) => u.email), ["kim_lee@test.kr"]);
});

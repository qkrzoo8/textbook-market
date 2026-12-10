// 경계 상황: 멱등 키 오용, 숨김 글 이력, 요청 목록 공개 범위, 잘못된 ID
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

let t, admin, seller, buyer, other, listing;
before(async () => {
  t = await startServer();
  admin = await t.makeAdmin("admin@test.kr");
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  other = await t.signup("other@test.kr", "제삼자");
  listing = await t.createListing(seller.token);
});
after(() => t.close());

test("Idempotency-Key: 형식이 잘못되면 400, 다른 요청에 같은 키를 쓰면 422", async () => {
  const bad = await t.call("POST", "/listings", { token: seller.token, body: t.listingInput(), headers: { "Idempotency-Key": "x" } });
  assert.equal(bad.status, 400);
  const key = { "Idempotency-Key": "shared-key-0001" };
  assert.equal((await t.call("POST", "/listings", { token: buyer.token, body: t.listingInput(), headers: key })).status, 201);
  const reuse = await t.call("POST", `/listings/${listing.id}/requests`, { token: buyer.token, body: {}, headers: key });
  assert.equal(reuse.status, 422);
  assert.equal(reuse.body.code, "IDEMPOTENCY_MISMATCH");
});

test("Idempotency-Key 는 사용자별: 다른 사용자가 같은 키를 써도 각자 처리된다", async () => {
  const key = { "Idempotency-Key": "per-user-key-01" };
  const a = await t.call("POST", "/listings", { token: seller.token, body: t.listingInput(), headers: key });
  const b = await t.call("POST", "/listings", { token: other.token, body: t.listingInput(), headers: key });
  assert.notEqual(a.body.id, b.body.id);
});

test("요청 목록: 판매자·관리자는 전부, 다른 회원은 자기 요청만", async () => {
  const l = await t.createListing(seller.token, { title: "요청 목록 테스트" });
  await t.requestBuy(buyer.token, l.id, "구매자 메시지");
  await t.requestBuy(other.token, l.id, "제삼자 메시지");
  const list = async (who) => (await t.call("GET", `/listings/${l.id}/requests`, { token: who.token })).body;
  assert.equal((await list(seller)).length, 2);
  assert.equal((await list(admin)).length, 2);
  const mine = await list(buyer);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].message, "구매자 메시지");
});

test("숨김 글의 진행 기록은 다른 사람에게 404, 판매자에게는 보인다", async () => {
  const l = await t.createListing(seller.token, { title: "숨길 책" });
  await t.call("PATCH", `/admin/listings/${l.id}/visibility`, { token: admin.token, body: { hidden: true, reason: "테스트" } });
  assert.equal((await t.call("GET", `/listings/${l.id}/events`)).status, 404);
  assert.equal((await t.call("GET", `/listings/${l.id}/events`, { token: seller.token })).status, 200);
});

test("잘못된 ID·없는 경로는 400·404 JSON 오류", async () => {
  for (const id of ["0", "-1", "abc", "1.5", "99999999999999999999"]) {
    assert.equal((await t.call("GET", `/listings/${id}`)).status, 400, id);
  }
  const r = await t.call("GET", "/nope");
  assert.equal(r.status, 404);
  assert.equal(r.body.code, "NOT_FOUND");
});

test("보안 헤더가 모든 응답에 붙는다", async () => {
  const r = await t.call("GET", "/health");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(r.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(r.headers.get("x-powered-by"), null);
});

test("대기중 요청을 취소하면 같은 교재에 다시 요청할 수 있다", async () => {
  const l = await t.createListing(seller.token, { title: "재요청 테스트" });
  const first = await t.requestBuy(buyer.token, l.id);
  assert.equal(first.status, 201);
  assert.equal((await t.call("POST", `/requests/${first.body.id}/cancel`, { token: buyer.token })).status, 200);
  const again = await t.requestBuy(buyer.token, l.id);
  assert.equal(again.status, 201);
  assert.notEqual(again.body.id, first.body.id);
  assert.equal(t.count("SELECT COUNT(*) n FROM purchase_requests WHERE listing_id=? AND buyer_id=?", l.id, buyer.user.id), 2);
});

test("헬스 체크: 로그인 없이 DB 상태와 가동 시간을 돌려준다", async () => {
  const r = await t.call("GET", "/health");
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "ok");
  assert.equal(typeof r.body.uptimeSec, "number");
});

test("권한: 판매자가 아니면 예약 해제·판매 중지·삭제 모두 403이고 상태는 그대로", async () => {
  const l = await t.createListing(seller.token, { title: "권한 테스트" });
  const req = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${req.body.id}/accept`, { token: seller.token });
  for (const who of [buyer, other]) {
    assert.equal((await t.call("POST", `/listings/${l.id}/release`, { token: who.token })).status, 403);
    assert.equal((await t.call("POST", `/listings/${l.id}/withdraw`, { token: who.token })).status, 403);
    assert.equal((await t.call("DELETE", `/listings/${l.id}`, { token: who.token })).status, 403);
  }
  assert.equal((await t.call("GET", `/listings/${l.id}`)).body.status, "RESERVED");
});

test("예약중인 교재는 판매 중지할 수 없다 (409, 먼저 예약 해제)", async () => {
  const l = await t.createListing(seller.token, { title: "예약 중 판매 중지" });
  const req = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${req.body.id}/accept`, { token: seller.token });
  const r = await t.call("POST", `/listings/${l.id}/withdraw`, { token: seller.token });
  assert.equal(r.status, 409);
  assert.equal((await t.call("GET", `/listings/${l.id}`)).body.status, "RESERVED");
  assert.equal(t.count("SELECT COUNT(*) n FROM purchase_requests WHERE id=? AND status='ACCEPTED'", req.body.id), 1);
});

test("삭제: 찜·가격 인하 알림이 있는 글도 지워지고, 신고 기록이 있으면 409", async () => {
  const l = await t.createListing(seller.token, { title: "찜된 글 삭제", price: 20000 });
  await t.call("PUT", `/listings/${l.id}/favorite`, { token: buyer.token });
  await t.call("PUT", `/listings/${l.id}`, { token: seller.token, body: t.listingInput({ title: "찜된 글 삭제", price: 15000 }) });
  assert.equal((await t.call("DELETE", `/listings/${l.id}`, { token: seller.token })).status, 204);
  assert.equal(t.count("SELECT COUNT(*) n FROM favorites WHERE listing_id=?", l.id), 0);
  assert.ok(t.count("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND type='PRICE_DROP'", buyer.user.id) >= 1);

  const reported = await t.createListing(seller.token, { title: "신고된 글" });
  await t.call("POST", `/listings/${reported.id}/reports`, { token: other.token, body: { reason: "SPAM", detail: "" } });
  const r = await t.call("DELETE", `/listings/${reported.id}`, { token: seller.token });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "HAS_REPORTS");
});

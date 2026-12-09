// 핵심 업무 흐름: 판매 등록 → 구매 요청 → 판매자 수락(예약) → 거래 완료 와 그 예외들
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";
import { enableFailpoint, clearFailpoints } from "../src/failpoints.js";

let t, seller, buyer, buyer2, other;
beforeEach(async () => {
  t = await startServer();
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  buyer2 = await t.signup("buyer2@test.kr", "구매자둘");
  other = await t.signup("other@test.kr", "제삼자");
});
afterEach(async () => {
  clearFailpoints();
  await t.close();
});

const listingStatus = (id) => t.db.prepare("SELECT status FROM listings WHERE id = ?").get(id).status;
const requestStatus = (id) => t.db.prepare("SELECT status FROM purchase_requests WHERE id = ?").get(id).status;

test("정상 흐름: 등록 → 요청 → 수락(예약) → 거래 완료", async () => {
  const l = await t.createListing(seller.token);
  assert.equal(l.status, "ON_SALE");
  const r = await t.requestBuy(buyer.token, l.id, "구매 원해요");
  assert.equal(r.status, 201);
  assert.equal(r.body.status, "PENDING");

  const acc = await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  assert.equal(acc.status, 200);
  assert.equal(acc.body.listing.status, "RESERVED");
  assert.equal(acc.body.request.status, "ACCEPTED");

  const done = await t.call("POST", `/listings/${l.id}/complete`, { token: seller.token });
  assert.equal(done.status, 200);
  assert.equal(listingStatus(l.id), "SOLD");
  assert.equal(requestStatus(r.body.id), "COMPLETED");

  const ev = await t.call("GET", `/listings/${l.id}/events`);
  assert.deepEqual(ev.body.map((e) => e.action), ["CREATE", "REQUEST", "ACCEPT", "COMPLETE"]);
});

test("수락 시 같은 교재의 다른 대기중 요청은 한 트랜잭션에서 자동 거절된다", async () => {
  const l = await t.createListing(seller.token);
  const r1 = await t.requestBuy(buyer.token, l.id);
  const r2 = await t.requestBuy(buyer2.token, l.id);
  await t.call("POST", `/requests/${r1.body.id}/accept`, { token: seller.token });
  assert.equal(requestStatus(r1.body.id), "ACCEPTED");
  assert.equal(requestStatus(r2.body.id), "REJECTED");
});

test("권한: 판매자가 아닌 사용자의 수락·거절·완료·수정은 403, 데이터는 그대로", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  for (const [method, path, body] of [
    ["POST", `/requests/${r.body.id}/accept`],
    ["POST", `/requests/${r.body.id}/reject`],
    ["POST", `/listings/${l.id}/withdraw`],
    ["PUT", `/listings/${l.id}`, t.listingInput({ price: 1 })],
    ["DELETE", `/listings/${l.id}`],
  ]) {
    const res = await t.call(method, path, { token: buyer.token, body });
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.equal(requestStatus(r.body.id), "PENDING");
  assert.equal(listingStatus(l.id), "ON_SALE");
  assert.equal(t.db.prepare("SELECT price FROM listings WHERE id=?").get(l.id).price, 20000);
});

test("권한: 다른 사람의 구매 요청은 취소할 수 없다 (403)", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  for (const who of [other, seller]) {
    const res = await t.call("POST", `/requests/${r.body.id}/cancel`, { token: who.token });
    assert.equal(res.status, 403);
  }
  assert.equal(requestStatus(r.body.id), "PENDING");
});

test("규칙: 본인 교재에는 구매 요청을 할 수 없다", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(seller.token, l.id);
  assert.equal(r.status, 403);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM purchase_requests"), 0);
});

test("규칙: 예약중인 교재에는 새 구매 요청을 받을 수 없다 (409)", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  const late = await t.requestBuy(buyer2.token, l.id);
  assert.equal(late.status, 409);
  assert.equal(late.body.code, "INVALID_STATE");
  assert.equal(t.count("SELECT COUNT(*) AS n FROM purchase_requests WHERE buyer_id = ?", buyer2.user.id), 0);
});

test("중복 요청: 같은 구매자가 같은 교재에 두 번 요청하면 두 번째는 409, 레코드는 1개", async () => {
  const l = await t.createListing(seller.token);
  assert.equal((await t.requestBuy(buyer.token, l.id)).status, 201);
  const again = await t.requestBuy(buyer.token, l.id);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "DUPLICATE_REQUEST");
  assert.equal(t.count("SELECT COUNT(*) AS n FROM purchase_requests WHERE listing_id = ?", l.id), 1);
});

test("중복 요청: 동시에 5번 보내도 진행 중 요청은 1개만 생긴다", async () => {
  const l = await t.createListing(seller.token);
  const results = await Promise.all(Array.from({ length: 5 }, () => t.requestBuy(buyer.token, l.id)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 4);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM purchase_requests WHERE listing_id = ?", l.id), 1);
});

test("중복 요청: 수락을 두 번 누르면 두 번째는 409이고 상태는 한 번만 바뀐다", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  const [a, b] = await Promise.all([
    t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token }),
    t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM listing_events WHERE action = 'ACCEPT'"), 1);
});

test("중복 등록: 같은 Idempotency-Key 로 두 번 등록하면 교재는 1개, 두 번째는 같은 응답을 재전송", async () => {
  const headers = { "Idempotency-Key": "form-submit-0001" };
  const a = await t.call("POST", "/listings", { token: seller.token, body: t.listingInput(), headers });
  const b = await t.call("POST", "/listings", { token: seller.token, body: t.listingInput(), headers });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.body.id, a.body.id);
  assert.equal(b.headers.get("idempotent-replayed"), "true");
  assert.equal(t.count("SELECT COUNT(*) AS n FROM listings"), 1);
});

test("상태 오류: 취소된 요청은 수락할 수 없다", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  assert.equal((await t.call("POST", `/requests/${r.body.id}/cancel`, { token: buyer.token })).status, 200);
  const acc = await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  assert.equal(acc.status, 409);
  assert.equal(listingStatus(l.id), "ON_SALE");
  assert.equal(requestStatus(r.body.id), "CANCELED");
});

test("구매자가 예약(수락된 요청)을 취소하면 교재는 다시 판매중이 된다", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  const c = await t.call("POST", `/requests/${r.body.id}/cancel`, { token: buyer.token });
  assert.equal(c.status, 200);
  assert.equal(listingStatus(l.id), "ON_SALE");
  // 다시 요청할 수 있다
  assert.equal((await t.requestBuy(buyer2.token, l.id)).status, 201);
});

test("판매자가 예약을 해제하면 수락했던 요청은 거절, 교재는 판매중", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  const rel = await t.call("POST", `/listings/${l.id}/release`, { token: seller.token });
  assert.equal(rel.status, 200);
  assert.equal(listingStatus(l.id), "ON_SALE");
  assert.equal(requestStatus(r.body.id), "REJECTED");
});

test("종료 상태: 거래 완료(SOLD)된 교재와 요청은 더 이상 바꿀 수 없다", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  await t.call("POST", `/listings/${l.id}/complete`, { token: seller.token });
  const attempts = [
    t.call("PUT", `/listings/${l.id}`, { token: seller.token, body: t.listingInput() }),
    t.call("DELETE", `/listings/${l.id}`, { token: seller.token }),
    t.call("POST", `/listings/${l.id}/withdraw`, { token: seller.token }),
    t.call("POST", `/listings/${l.id}/release`, { token: seller.token }),
    t.call("POST", `/listings/${l.id}/complete`, { token: seller.token }),
    t.call("POST", `/requests/${r.body.id}/cancel`, { token: buyer.token }),
    t.requestBuy(buyer2.token, l.id),
  ];
  for (const res of await Promise.all(attempts)) assert.equal(res.status, 409);
  assert.equal(listingStatus(l.id), "SOLD");
  assert.equal(requestStatus(r.body.id), "COMPLETED");
});

test("판매 중지: 대기중 요청은 모두 거절되고, 이후 요청·수락 불가", async () => {
  const l = await t.createListing(seller.token);
  const r1 = await t.requestBuy(buyer.token, l.id);
  const r2 = await t.requestBuy(buyer2.token, l.id);
  assert.equal((await t.call("POST", `/listings/${l.id}/withdraw`, { token: seller.token })).status, 200);
  assert.equal(requestStatus(r1.body.id), "REJECTED");
  assert.equal(requestStatus(r2.body.id), "REJECTED");
  assert.equal((await t.requestBuy(other.token, l.id)).status, 409);
});

test("삭제: 요청 기록이 있으면 409(판매 중지 안내), 없으면 204", async () => {
  const a = await t.createListing(seller.token);
  await t.requestBuy(buyer.token, a.id);
  const del = await t.call("DELETE", `/listings/${a.id}`, { token: seller.token });
  assert.equal(del.status, 409);
  assert.equal(del.body.code, "HAS_REQUESTS");
  const b = await t.createListing(seller.token);
  assert.equal((await t.call("DELETE", `/listings/${b.id}`, { token: seller.token })).status, 204);
  assert.equal((await t.call("GET", `/listings/${b.id}`)).status, 404);
});

test("수정: 예약중인 교재는 판매자라도 수정할 수 없다 (409)", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  const res = await t.call("PUT", `/listings/${l.id}`, { token: seller.token, body: t.listingInput({ price: 1 }) });
  assert.equal(res.status, 409);
  assert.equal(t.db.prepare("SELECT price FROM listings WHERE id=?").get(l.id).price, 20000);
});

test("입력 오류: 필수값 누락·음수 가격·허용되지 않은 필드는 400, 저장되지 않음", async () => {
  for (const body of [
    t.listingInput({ title: "  " }),
    t.listingInput({ price: -1 }),
    t.listingInput({ price: "1000" }),
    t.listingInput({ condition: "S" }),
    { ...t.listingInput(), status: "SOLD" },
  ]) {
    const r = await t.call("POST", "/listings", { token: seller.token, body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.ok(r.body.message);
  }
  const broken = await t.call("POST", "/listings", { token: seller.token, body: "{not json" });
  assert.equal(broken.status, 400);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM listings"), 0);
});

test("처리 도중 오류: 수락 중 실패하면 요청·교재·다른 요청·이력 모두 이전 상태로 되돌려진다", async () => {
  const l = await t.createListing(seller.token);
  const r1 = await t.requestBuy(buyer.token, l.id);
  const r2 = await t.requestBuy(buyer2.token, l.id);
  enableFailpoint("accept.afterRequestUpdate");
  const res = await t.call("POST", `/requests/${r1.body.id}/accept`, { token: seller.token });
  assert.equal(res.status, 500);
  assert.match(res.body.message, /저장하지 않았습니다/);
  assert.equal(requestStatus(r1.body.id), "PENDING");
  assert.equal(requestStatus(r2.body.id), "PENDING");
  assert.equal(listingStatus(l.id), "ON_SALE");
  assert.equal(t.count("SELECT COUNT(*) AS n FROM listing_events WHERE action = 'ACCEPT'"), 0);
  // 오류가 해소되면 같은 요청을 정상 처리할 수 있다
  clearFailpoints();
  assert.equal((await t.call("POST", `/requests/${r1.body.id}/accept`, { token: seller.token })).status, 200);
});

test("처리 도중 오류: 거래 완료 중 실패하면 요청은 ACCEPTED, 교재는 RESERVED 로 유지", async () => {
  const l = await t.createListing(seller.token);
  const r = await t.requestBuy(buyer.token, l.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  enableFailpoint("complete.afterRequestUpdate");
  const res = await t.call("POST", `/listings/${l.id}/complete`, { token: seller.token });
  assert.equal(res.status, 500);
  assert.equal(requestStatus(r.body.id), "ACCEPTED");
  assert.equal(listingStatus(l.id), "RESERVED");
});

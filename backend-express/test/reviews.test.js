// 거래 후기 규칙
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

let t, seller, buyer, other, listing, req;
beforeEach(async () => {
  t = await startServer();
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  other = await t.signup("other@test.kr", "제삼자");
  listing = await t.createListing(seller.token);
  req = (await t.requestBuy(buyer.token, listing.id)).body;
});
afterEach(() => t.close());

const accept = () => t.call("POST", `/requests/${req.id}/accept`, { token: seller.token });
const complete = () => t.call("POST", `/listings/${listing.id}/complete`, { token: seller.token });
const review = (who, body = { rating: 5, comment: "친절해요" }) =>
  t.call("POST", `/requests/${req.id}/review`, { token: who.token, body });

test("후기: 거래 완료 후 구매자는 후기를 남길 수 있다", async () => {
  await accept();
  await complete();
  const r = await review(buyer);
  assert.equal(r.status, 201);
  assert.equal(r.body.rating, 5);
  assert.equal(r.body.sellerId, seller.user.id);
});

test("후기: 거래가 완료되기 전(대기·예약)에는 409", async () => {
  assert.equal((await review(buyer)).status, 409);
  await accept();
  assert.equal((await review(buyer)).status, 409);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM reviews"), 0);
});

test("후기: 판매자나 제삼자는 남길 수 없다 (403)", async () => {
  await accept();
  await complete();
  assert.equal((await review(seller)).status, 403);
  assert.equal((await review(other)).status, 403);
});

test("후기: 같은 거래에 두 번 남기면 409, 동시에 보내도 1건만 저장", async () => {
  await accept();
  await complete();
  const results = await Promise.all([review(buyer), review(buyer), review(buyer)]);
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.ok(results.filter((r) => r.status !== 201).every((r) => r.body.code === "DUPLICATE_REVIEW"));
  assert.equal(t.count("SELECT COUNT(*) AS n FROM reviews"), 1);
});

test("후기: 평점은 1~5 정수만", async () => {
  await accept();
  await complete();
  for (const rating of [0, 6, 3.5, "5"]) assert.equal((await review(buyer, { rating })).status, 400);
});

test("판매자 평점: 후기가 쌓이면 판매글에 평균 평점과 후기 수가 표시된다", async () => {
  let l = (await t.call("GET", `/listings/${listing.id}`)).body;
  assert.equal(l.sellerRating, null);
  assert.equal(l.sellerReviewCount, 0);
  await accept();
  await complete();
  await review(buyer, { rating: 4 });
  const l2 = await t.createListing(seller.token, { title: "두 번째 책" });
  const r2 = (await t.requestBuy(other.token, l2.id)).body;
  await t.call("POST", `/requests/${r2.id}/accept`, { token: seller.token });
  await t.call("POST", `/listings/${l2.id}/complete`, { token: seller.token });
  await t.call("POST", `/requests/${r2.id}/review`, { token: other.token, body: { rating: 5 } });
  l = (await t.call("GET", `/listings/${l2.id}`)).body;
  assert.equal(l.sellerRating, 4.5);
  assert.equal(l.sellerReviewCount, 2);
});

test("판매자 후기 목록: 누구나 조회할 수 있고 없는 사용자는 404", async () => {
  await accept();
  await complete();
  await review(buyer, { rating: 3, comment: "보통" });
  const r = await t.call("GET", `/users/${seller.user.id}/reviews`);
  assert.equal(r.status, 200);
  assert.equal(r.body.count, 1);
  assert.equal(r.body.rating, 3);
  assert.equal(r.body.items[0].buyerName, "구매자");
  assert.equal(r.body.seller.email, undefined);
  assert.equal((await t.call("GET", "/users/9999/reviews")).status, 404);
});

test("내 구매 요청 목록에 후기 작성 여부가 표시된다", async () => {
  await accept();
  await complete();
  let mine = (await t.call("GET", "/me/requests", { token: buyer.token })).body;
  assert.equal(mine[0].review, null);
  await review(buyer, { rating: 5 });
  mine = (await t.call("GET", "/me/requests", { token: buyer.token })).body;
  assert.equal(mine[0].review.rating, 5);
});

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

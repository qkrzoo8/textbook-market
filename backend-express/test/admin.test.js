// 관리자 역할: 부적절한 판매글 숨김/해제
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

let t, admin, seller, buyer, listing;
before(async () => {
  t = await startServer();
  admin = await t.makeAdmin("admin@test.kr");
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  listing = await t.createListing(seller.token);
});
after(() => t.close());

test("일반 사용자(판매자 본인 포함)는 숨김 처리를 할 수 없다 (403)", async () => {
  for (const who of [seller, buyer]) {
    const r = await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, {
      token: who.token,
      body: { hidden: true, reason: "테스트" },
    });
    assert.equal(r.status, 403);
  }
  assert.equal(t.db.prepare("SELECT hidden FROM listings WHERE id=?").get(listing.id).hidden, 0);
});

test("관리자가 숨기면 목록·상세에서 사라지고 구매 요청도 막힌다", async () => {
  const r = await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, {
    token: admin.token,
    body: { hidden: true, reason: "허위 매물 신고" },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.hidden, true);
  const list = await t.call("GET", "/listings");
  assert.equal(list.body.some((l) => l.id === listing.id), false);
  assert.equal((await t.call("GET", `/listings/${listing.id}`, { token: buyer.token })).status, 404);
  assert.equal((await t.requestBuy(buyer.token, listing.id)).status, 404);
  // 판매자 본인은 숨김 사유를 볼 수 있다
  const own = await t.call("GET", `/listings/${listing.id}`, { token: seller.token });
  assert.equal(own.body.hiddenReason, "허위 매물 신고");
  // 관리자는 includeHidden 으로 숨김 글까지 조회
  const all = await t.call("GET", "/listings?includeHidden=1", { token: admin.token });
  assert.ok(all.body.some((l) => l.id === listing.id));
});

test("숨김 해제 후에는 다시 요청할 수 있다", async () => {
  const r = await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, {
    token: admin.token,
    body: { hidden: false },
  });
  assert.equal(r.status, 200);
  assert.equal((await t.requestBuy(buyer.token, listing.id)).status, 201);
});

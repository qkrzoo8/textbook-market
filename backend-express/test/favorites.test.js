// 찜하기와 가격 인하 알림
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

let t, seller, buyer, buyer2, listing;
beforeEach(async () => {
  t = await startServer();
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  buyer2 = await t.signup("buyer2@test.kr", "구매자둘");
  listing = await t.createListing(seller.token, { price: 20000 });
});
afterEach(() => t.close());

const fav = (who, method = "PUT", id = listing.id) => t.call(method, `/listings/${id}/favorite`, { token: who.token });

test("찜: 추가하면 찜 수가 늘고 상세에 찜 여부가 표시된다", async () => {
  const r = await fav(buyer);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { listingId: listing.id, favorited: true, count: 1 });
  const d = await t.call("GET", `/listings/${listing.id}`, { token: buyer.token });
  assert.equal(d.body.favorited, true);
  assert.equal(d.body.favoriteCount, 1);
});

test("찜: 여러 번 눌러도 1개 (멱등), 해제도 멱등", async () => {
  await Promise.all([fav(buyer), fav(buyer), fav(buyer)]);
  assert.equal(t.count("SELECT COUNT(*) AS n FROM favorites"), 1);
  assert.equal((await fav(buyer, "DELETE")).body.count, 0);
  assert.equal((await fav(buyer, "DELETE")).status, 200);
});

test("찜: 본인 교재는 403, 없는 교재는 404, 로그인 필요", async () => {
  assert.equal((await fav(seller)).status, 403);
  assert.equal((await fav(buyer, "PUT", 9999)).status, 404);
  assert.equal((await t.call("PUT", `/listings/${listing.id}/favorite`)).status, 401);
});

test("내 찜 목록: 최근에 찜한 순서", async () => {
  const l2 = await t.createListing(seller.token, { title: "두 번째" });
  await fav(buyer);
  await new Promise((r) => setTimeout(r, 5));
  await fav(buyer, "PUT", l2.id);
  const r = await t.call("GET", "/me/favorites", { token: buyer.token });
  assert.deepEqual(r.body.map((l) => l.title), ["두 번째", listing.title]);
});

test("가격 인하 알림: 가격을 내리면 찜한 사람에게만, 올리면 알림 없음", async () => {
  await fav(buyer);
  await t.call("PUT", `/listings/${listing.id}`, { token: seller.token, body: t.listingInput({ price: 25000 }) });
  assert.equal(t.count("SELECT COUNT(*) AS n FROM notifications WHERE type='PRICE_DROP'"), 0);
  await t.call("PUT", `/listings/${listing.id}`, { token: seller.token, body: t.listingInput({ price: 15000 }) });
  const n = (await t.call("GET", "/me/notifications", { token: buyer.token })).body;
  assert.equal(n[0].type, "PRICE_DROP");
  assert.match(n[0].message, /15,000원/);
  assert.equal((await t.call("GET", "/me/notifications", { token: buyer2.token })).body.length, 0);
});

test("찜: 관리자가 숨긴 교재는 새로 찜할 수 없고 내 찜 목록에서도 빠진다", async () => {
  const admin = await t.makeAdmin("admin@test.kr");
  assert.equal((await fav(buyer)).status, 200);
  const hide = await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, { token: admin.token, body: { hidden: true } });
  assert.equal(hide.status, 200);
  assert.equal((await fav(buyer2)).status, 404);
  const mine = await t.call("GET", "/me/favorites", { token: buyer.token });
  assert.equal(mine.body.length, 0);
  // 숨김을 풀면 기존 찜은 그대로 다시 보인다
  await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, { token: admin.token, body: { hidden: false } });
  assert.equal((await t.call("GET", "/me/favorites", { token: buyer.token })).body.length, 1);
});

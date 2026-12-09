// 알림: 거래 상태 변경 시 상대방에게 남고, 본인만 읽음 처리할 수 있다
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";
import { enableFailpoint, clearFailpoints } from "../src/failpoints.js";

let t, seller, buyer, buyer2, listing;
beforeEach(async () => {
  t = await startServer();
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  buyer2 = await t.signup("buyer2@test.kr", "구매자둘");
  listing = await t.createListing(seller.token, { title: "알림 테스트 책" });
});
afterEach(() => {
  clearFailpoints();
  return t.close();
});

const inbox = async (who) => (await t.call("GET", "/me/notifications", { token: who.token })).body;
const unread = async (who) => (await t.call("GET", "/me/notifications/unread-count", { token: who.token })).body.count;

test("구매 요청이 오면 판매자에게 알림", async () => {
  await t.requestBuy(buyer.token, listing.id);
  const n = await inbox(seller);
  assert.equal(n.length, 1);
  assert.equal(n[0].type, "REQUEST");
  assert.match(n[0].message, /구매자님이/);
  assert.equal(await unread(seller), 1);
  assert.equal((await inbox(buyer)).length, 0);
});

test("수락하면 수락된 구매자는 ACCEPTED, 자동 거절된 구매자는 REJECTED 알림", async () => {
  const r1 = await t.requestBuy(buyer.token, listing.id);
  await t.requestBuy(buyer2.token, listing.id);
  await t.call("POST", `/requests/${r1.body.id}/accept`, { token: seller.token });
  assert.equal((await inbox(buyer))[0].type, "ACCEPTED");
  assert.equal((await inbox(buyer2))[0].type, "REJECTED");
});

test("거래 완료되면 구매자에게 후기 요청 알림", async () => {
  const r = await t.requestBuy(buyer.token, listing.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  await t.call("POST", `/listings/${listing.id}/complete`, { token: seller.token });
  const n = await inbox(buyer);
  assert.equal(n[0].type, "COMPLETED");
  assert.match(n[0].message, /후기/);
});

test("판매 중지하면 대기중 구매자 모두에게 알림", async () => {
  await t.requestBuy(buyer.token, listing.id);
  await t.requestBuy(buyer2.token, listing.id);
  await t.call("POST", `/listings/${listing.id}/withdraw`, { token: seller.token });
  assert.equal((await inbox(buyer))[0].type, "REJECTED");
  assert.equal((await inbox(buyer2))[0].type, "REJECTED");
});

test("거절된 요청(409)이나 롤백된 처리에서는 알림이 생기지 않는다", async () => {
  const r = await t.requestBuy(buyer.token, listing.id);
  await t.requestBuy(buyer.token, listing.id); // 중복 요청 409
  assert.equal((await inbox(seller)).length, 1);
  enableFailpoint("accept.afterRequestUpdate");
  assert.equal((await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token })).status, 500);
  assert.equal((await inbox(buyer)).length, 0);
});

test("읽음 처리: 본인 알림만, 다른 사람 알림은 404", async () => {
  await t.requestBuy(buyer.token, listing.id);
  const [n] = await inbox(seller);
  assert.equal((await t.call("POST", `/me/notifications/${n.id}/read`, { token: buyer.token })).status, 404);
  const ok = await t.call("POST", `/me/notifications/${n.id}/read`, { token: seller.token });
  assert.equal(ok.body.read, true);
  // 두 번 읽어도 그대로 (멱등)
  assert.equal((await t.call("POST", `/me/notifications/${n.id}/read`, { token: seller.token })).status, 200);
  assert.equal(await unread(seller), 0);
});

test("모두 읽음: 안 읽은 알림 수만큼 처리하고 0이 된다", async () => {
  await t.requestBuy(buyer.token, listing.id);
  await t.requestBuy(buyer2.token, listing.id);
  const r = await t.call("POST", "/me/notifications/read-all", { token: seller.token });
  assert.equal(r.body.updated, 2);
  assert.equal(await unread(seller), 0);
  assert.equal((await t.call("GET", "/me/notifications?unread=1", { token: seller.token })).body.length, 0);
});

test("알림 API는 로그인이 필요하다", async () => {
  assert.equal((await t.call("GET", "/me/notifications")).status, 401);
});

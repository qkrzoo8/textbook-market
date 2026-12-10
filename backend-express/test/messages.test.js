// 쪽지: 구매 요청별로 판매자·구매자만 주고받는다
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";
import { enableFailpoint, clearFailpoints } from "../src/failpoints.js";

let t, admin, seller, buyer, other, listing, request;
beforeEach(async () => {
  t = await startServer();
  admin = await t.makeAdmin("admin@test.kr");
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  other = await t.signup("other@test.kr", "제삼자");
  listing = await t.createListing(seller.token, { title: "쪽지 테스트 교재" });
  request = (await t.requestBuy(buyer.token, listing.id, "살게요")).body;
});
afterEach(() => {
  clearFailpoints();
  return t.close();
});

const send = (who, body, id = request.id) => t.call("POST", `/requests/${id}/messages`, { token: who.token, body: { body } });
const list = (who, id = request.id) => t.call("GET", `/requests/${id}/messages`, { token: who.token });

test("쪽지: 구매자와 판매자가 주고받고, 보낸 순서대로 보인다", async () => {
  assert.equal((await send(buyer, "내일 3시 공대 7호관 괜찮으세요?")).status, 201);
  const r = await send(seller, "네 좋아요");
  assert.equal(r.body.mine, true);
  assert.equal(r.body.senderName, "판매자");
  const got = await list(buyer);
  assert.equal(got.status, 200);
  assert.equal(got.body.canSend, true);
  assert.deepEqual(got.body.items.map((m) => [m.body, m.mine]), [
    ["내일 3시 공대 7호관 괜찮으세요?", true],
    ["네 좋아요", false],
  ]);
});

test("쪽지: 받는 사람에게만 알림이 간다", async () => {
  await send(buyer, "안녕하세요");
  const sellerNotes = (await t.call("GET", "/me/notifications", { token: seller.token })).body;
  assert.equal(sellerNotes.filter((n) => n.type === "MESSAGE").length, 1);
  assert.match(sellerNotes.find((n) => n.type === "MESSAGE").message, /구매자님의 쪽지/);
  const buyerNotes = (await t.call("GET", "/me/notifications", { token: buyer.token })).body;
  assert.equal(buyerNotes.filter((n) => n.type === "MESSAGE").length, 0);
});

test("쪽지 권한: 제삼자는 읽기·보내기 403, 관리자는 읽기만, 로그인 없으면 401", async () => {
  await send(buyer, "첫 쪽지");
  assert.equal((await list(other)).status, 403);
  assert.equal((await send(other, "끼어들기")).status, 403);
  const adminView = await list(admin);
  assert.equal(adminView.status, 200);
  assert.equal(adminView.body.canSend, false);
  assert.equal((await send(admin, "관리자")).status, 403);
  assert.equal((await t.call("GET", `/requests/${request.id}/messages`)).status, 401);
  assert.equal(t.count("SELECT COUNT(*) n FROM request_messages"), 1);
});

test("쪽지 상태: 예약 중에는 보낼 수 있고, 거래 완료·거절·취소된 요청에는 409", async () => {
  await t.call("POST", `/requests/${request.id}/accept`, { token: seller.token });
  assert.equal((await send(buyer, "예약 감사합니다")).status, 201);
  await t.call("POST", `/listings/${listing.id}/complete`, { token: seller.token });
  const done = await send(buyer, "잘 받았어요");
  assert.equal(done.status, 409);
  assert.equal((await list(buyer)).body.canSend, false);

  const l2 = await t.createListing(seller.token, { title: "두 번째" });
  const r2 = (await t.requestBuy(buyer.token, l2.id)).body;
  await t.call("POST", `/requests/${r2.id}/cancel`, { token: buyer.token });
  assert.equal((await send(seller, "취소하셨네요", r2.id)).status, 409);
});

test("쪽지 입력: 빈 내용·500자 초과는 400, 없는 요청은 404", async () => {
  assert.equal((await send(buyer, "   ")).status, 400);
  assert.equal((await send(buyer, "가".repeat(501))).status, 400);
  assert.equal((await send(buyer, "가".repeat(500))).status, 201);
  assert.equal((await send(buyer, "있나요", 99999)).status, 404);
});

test("쪽지: 숨김 처리된 교재의 요청에는 보낼 수 없다 (409)", async () => {
  await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, { token: admin.token, body: { hidden: true } });
  assert.equal((await send(seller, "숨겨졌네요")).status, 409);
});

test("처리 도중 오류: 알림 저장 전에 실패하면 쪽지도 남지 않는다 (롤백)", async () => {
  enableFailpoint("message.afterInsert");
  assert.equal((await send(buyer, "롤백될 쪽지")).status, 500);
  assert.equal(t.count("SELECT COUNT(*) n FROM request_messages"), 0);
  assert.equal(t.count("SELECT COUNT(*) n FROM notifications WHERE type='MESSAGE'"), 0);
});

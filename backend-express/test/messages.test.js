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

const inbox = (who) => t.call("GET", "/me/messages", { token: who.token });
const unread = async (who) => (await t.call("GET", "/me/messages/unread-count", { token: who.token })).body.count;

test("쪽지함: 구매자·판매자 모두에게 대화가 보이고, 상대 이름·마지막 쪽지·역할이 나온다", async () => {
  await send(buyer, "첫 쪽지");
  await send(seller, "답장입니다");
  const b = (await inbox(buyer)).body;
  assert.equal(b.length, 1);
  assert.equal(b[0].role, "BUYER");
  assert.equal(b[0].otherName, "판매자");
  assert.equal(b[0].listing.title, "쪽지 테스트 교재");
  assert.deepEqual(b[0].lastMessage && [b[0].lastMessage.body, b[0].lastMessage.mine], ["답장입니다", false]);
  const s = (await inbox(seller)).body;
  assert.equal(s[0].role, "SELLER");
  assert.equal(s[0].otherName, "구매자");
  assert.equal((await inbox(other)).body.length, 0, "제삼자에게는 남의 대화가 보이지 않는다");
});

test("쪽지함: 안 읽은 수는 상대가 보낸 것만 세고, 대화를 열면 0이 된다", async () => {
  await send(buyer, "하나");
  await send(buyer, "둘");
  assert.equal(await unread(buyer), 0, "내가 보낸 쪽지는 안 읽은 수에 들어가지 않는다");
  assert.equal(await unread(seller), 2);
  assert.equal((await inbox(seller)).body[0].unread, 2);
  await list(seller);
  assert.equal(await unread(seller), 0);
  await send(buyer, "셋");
  assert.equal(await unread(seller), 1, "연 뒤에 온 쪽지만 다시 센다");
  await send(seller, "답장");
  assert.equal(await unread(seller), 0, "답장을 보내면 그때까지 읽은 것으로 본다");
});

test("쪽지함: 관리자가 열람해도 당사자의 안 읽은 수는 그대로다", async () => {
  await send(buyer, "관리자가 보기 전");
  await list(admin);
  assert.equal(await unread(seller), 1);
});

test("쪽지함: 쪽지 없는 끝난 요청은 빠지고, 진행 중 요청은 쪽지가 없어도 보인다", async () => {
  assert.equal((await inbox(buyer)).body.length, 1, "대기 중 요청은 쪽지 전에도 보인다");
  await t.call("POST", `/requests/${request.id}/cancel`, { token: buyer.token });
  assert.equal((await inbox(buyer)).body.length, 0);
});

test("쪽지함: 로그인하지 않으면 401", async () => {
  assert.equal((await t.call("GET", "/me/messages")).status, 401);
});

// 교재 사진: 판매자만, 판매중일 때만, 형식·크기·개수 제한
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

// 1x1 PNG
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);

let t, admin, seller, buyer, listing;
beforeEach(async () => {
  t = await startServer();
  admin = await t.makeAdmin("admin@test.kr");
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  listing = await t.createListing(seller.token, { title: "사진 테스트" });
});
afterEach(() => t.close());

test("사진: 판매자가 올리면 상세에 사진 목록, 목록에 대표 사진이 나오고 그대로 내려받을 수 있다", async () => {
  const a = await t.upload(seller.token, listing.id, PNG);
  assert.equal(a.status, 201);
  assert.equal((await t.upload(seller.token, listing.id, JPEG, "image/jpeg")).status, 201);
  const detail = (await t.call("GET", `/listings/${listing.id}`)).body;
  assert.equal(detail.photos.length, 2);
  assert.equal(detail.photos[0].url, a.body.url);
  const inList = (await t.call("GET", "/listings")).body.find((l) => l.id === listing.id);
  assert.equal(inList.thumbnailUrl, a.body.url);
  const img = await t.raw(a.body.url);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(PNG));
});

test("사진 형식: 이름·Content-Type 과 상관없이 파일 내용이 이미지가 아니면 415", async () => {
  const fake = Buffer.from("<script>alert(1)</script>");
  const r = await t.upload(seller.token, listing.id, fake, "image/png");
  assert.equal(r.status, 415);
  assert.equal((await t.upload(seller.token, listing.id, Buffer.alloc(0))).status, 400);
  assert.equal(t.count("SELECT COUNT(*) n FROM listing_photos"), 0);
});

test("사진 크기·개수: 5MB 넘으면 413, 6번째 사진은 409", async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
  const r = await t.upload(seller.token, listing.id, big);
  assert.equal(r.status, 413);
  assert.equal(r.body.code, "PAYLOAD_TOO_LARGE");
  for (let i = 0; i < 5; i++) assert.equal((await t.upload(seller.token, listing.id, PNG)).status, 201);
  const sixth = await t.upload(seller.token, listing.id, PNG);
  assert.equal(sixth.status, 409);
  assert.equal(sixth.body.code, "TOO_MANY_PHOTOS");
  assert.equal(t.count("SELECT COUNT(*) n FROM listing_photos"), 5);
});

test("사진 동시 업로드: 6장을 한꺼번에 보내도 5장까지만 저장된다", async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => t.upload(seller.token, listing.id, PNG)));
  assert.equal(results.filter((r) => r.status === 201).length, 5);
  assert.equal(t.count("SELECT COUNT(*) n FROM listing_photos"), 5);
});

test("사진 권한: 로그인 없으면 401, 다른 회원·관리자는 403, 예약중이면 판매자도 409", async () => {
  assert.equal((await t.upload(null, listing.id, PNG)).status, 401);
  assert.equal((await t.upload(buyer.token, listing.id, PNG)).status, 403);
  assert.equal((await t.upload(admin.token, listing.id, PNG)).status, 403);
  const photo = (await t.upload(seller.token, listing.id, PNG)).body;
  assert.equal((await t.call("DELETE", `/listings/${listing.id}/photos/${photo.id}`, { token: buyer.token })).status, 403);
  const req = await t.requestBuy(buyer.token, listing.id);
  await t.call("POST", `/requests/${req.body.id}/accept`, { token: seller.token });
  assert.equal((await t.upload(seller.token, listing.id, PNG)).status, 409);
  assert.equal((await t.call("DELETE", `/listings/${listing.id}/photos/${photo.id}`, { token: seller.token })).status, 409);
});

test("사진 삭제: 판매자가 지우면 204, 다른 글의 사진 번호로는 404", async () => {
  const photo = (await t.upload(seller.token, listing.id, PNG)).body;
  const other = await t.createListing(seller.token, { title: "다른 글" });
  assert.equal((await t.call("DELETE", `/listings/${other.id}/photos/${photo.id}`, { token: seller.token })).status, 404);
  assert.equal((await t.call("DELETE", `/listings/${listing.id}/photos/${photo.id}`, { token: seller.token })).status, 204);
  assert.equal((await t.raw(photo.url)).status, 404);
});

test("숨김 처리된 글의 사진은 보이지 않고, 글을 지우면 사진도 지워진다", async () => {
  const photo = (await t.upload(seller.token, listing.id, PNG)).body;
  await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, { token: admin.token, body: { hidden: true } });
  assert.equal((await t.raw(photo.url)).status, 404);
  await t.call("PATCH", `/admin/listings/${listing.id}/visibility`, { token: admin.token, body: { hidden: false } });
  assert.equal((await t.raw(photo.url)).status, 200);
  assert.equal((await t.call("DELETE", `/listings/${listing.id}`, { token: seller.token })).status, 204);
  assert.equal(t.count("SELECT COUNT(*) n FROM listing_photos"), 0);
});

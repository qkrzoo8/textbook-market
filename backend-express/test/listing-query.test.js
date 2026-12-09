// 목록 조회: 가격 범위, 정렬, 페이지
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

let t, seller, buyer;
before(async () => {
  t = await startServer();
  seller = await t.signup("seller@test.kr", "판매자");
  buyer = await t.signup("buyer@test.kr", "구매자");
  for (const [title, price] of [["A", 5000], ["B", 15000], ["C", 25000], ["D", 10000], ["E", 30000]])
    await t.createListing(seller.token, { title, price });
  const d = (await t.call("GET", "/listings")).body.find((l) => l.title === "D");
  await t.call("PUT", `/listings/${d.id}/favorite`, { token: buyer.token });
});
after(() => t.close());

const titles = async (qs) => (await t.call("GET", `/listings?${qs}`)).body.map((l) => l.title);

test("가격 범위: 최소·최대 가격으로 좁힌다 (경계 포함)", async () => {
  assert.deepEqual((await titles("minPrice=10000&maxPrice=25000&sort=price_asc")), ["D", "B", "C"]);
});

test("정렬: 가격 낮은순·높은순·인기순·최신순", async () => {
  assert.deepEqual(await titles("sort=price_asc"), ["A", "D", "B", "C", "E"]);
  assert.deepEqual(await titles("sort=price_desc"), ["E", "C", "B", "D", "A"]);
  assert.equal((await titles("sort=popular"))[0], "D");
  assert.deepEqual(await titles("sort=latest"), ["E", "D", "C", "B", "A"]);
});

test("페이지: size 만큼 나누고 전체 개수는 X-Total-Count 헤더", async () => {
  const p1 = await t.call("GET", "/listings?size=2&page=1&sort=price_asc");
  const p3 = await t.call("GET", "/listings?size=2&page=3&sort=price_asc");
  assert.deepEqual(p1.body.map((l) => l.title), ["A", "D"]);
  assert.deepEqual(p3.body.map((l) => l.title), ["E"]);
  assert.equal(p1.headers.get("x-total-count"), "5");
});

test("판매중이 예약중·완료보다 항상 앞에 온다", async () => {
  const a = (await t.call("GET", "/listings?sort=price_asc")).body[0]; // 가장 싼 A
  const r = await t.requestBuy(buyer.token, a.id);
  await t.call("POST", `/requests/${r.body.id}/accept`, { token: seller.token });
  const list = await titles("sort=price_asc");
  assert.equal(list.at(-1), "A");
});

test("잘못된 조회 값은 400", async () => {
  for (const qs of ["minPrice=-1", "maxPrice=abc", "minPrice=20000&maxPrice=1000", "sort=random", "page=0", "size=51"])
    assert.equal((await t.call("GET", `/listings?${qs}`)).status, 400, qs);
});

test("검색어의 %·_ 는 글자 그대로 찾는다", async () => {
  await t.createListing(seller.token, { title: "C_프로그래밍 100% 정복", course: "C프로그래밍" });
  await t.createListing(seller.token, { title: "CX프로그래밍", course: "C프로그래밍" });
  assert.deepEqual(await titles(`q=${encodeURIComponent("C_프로")}`), ["C_프로그래밍 100% 정복"]);
  assert.deepEqual(await titles(`q=${encodeURIComponent("100%")}`), ["C_프로그래밍 100% 정복"]);
  assert.deepEqual(await titles(`q=${encodeURIComponent("%")}`), ["C_프로그래밍 100% 정복"]);
});

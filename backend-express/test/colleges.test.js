// 단과대학·구분 분류
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

let t, seller;
before(async () => {
  t = await startServer();
  seller = await t.signup("seller@test.kr", "판매자");
  await t.createListing(seller.token, { title: "자료구조", college: "ENG", category: "MAJOR" });
  await t.createListing(seller.token, { title: "공학수학", college: "ENG", category: "GENERAL", department: "" });
  await t.createListing(seller.token, { title: "글쓰기", college: "ETC", category: "GENERAL", department: "" });
  await t.createListing(seller.token, { title: "심리학", college: "SOC", category: "ELECTIVE", department: "" });
});
after(() => t.close());

test("단과대학 목록: 기본 단과대학이 순서대로 나오고 판매중 수가 집계된다", async () => {
  const r = await t.call("GET", "/colleges");
  assert.equal(r.status, 200);
  assert.ok(r.body.length >= 10);
  const eng = r.body.find((c) => c.code === "ENG");
  assert.equal(eng.name, "공과대학");
  assert.equal(eng.onSale, 2);
  assert.deepEqual(eng.byCategory, { GENERAL: 1, MAJOR: 1, ELECTIVE: 0 });
  assert.equal(r.body.find((c) => c.code === "HUM").onSale, 0);
});

test("목록 필터: 단과대학과 구분으로 좁힐 수 있다", async () => {
  const eng = await t.call("GET", "/listings?college=ENG");
  assert.deepEqual(eng.body.map((l) => l.title).sort(), ["공학수학", "자료구조"]);
  const engMajor = await t.call("GET", "/listings?college=ENG&category=MAJOR");
  assert.deepEqual(engMajor.body.map((l) => l.title), ["자료구조"]);
  const general = await t.call("GET", "/listings?category=GENERAL");
  assert.equal(general.body.length, 2);
  assert.equal(eng.body[0].college.name, "공과대학");
});

test("등록 검사: 단과대학·구분은 필수이고 없는 값은 400", async () => {
  for (const over of [{ college: "" }, { college: "NOPE" }, { category: "" }, { category: "CORE" }]) {
    const r = await t.call("POST", "/listings", { token: seller.token, body: t.listingInput(over) });
    assert.equal(r.status, 400, JSON.stringify(over));
  }
  assert.equal((await t.call("GET", "/listings?category=CORE")).status, 400);
});

test("판매 중·숨김이 아닌 교재만 단과대학 집계에 포함된다", async () => {
  const l = await t.createListing(seller.token, { title: "중지할 책", college: "HUM", category: "MAJOR" });
  assert.equal((await t.call("GET", "/colleges")).body.find((c) => c.code === "HUM").onSale, 1);
  await t.call("POST", `/listings/${l.id}/withdraw`, { token: seller.token });
  assert.equal((await t.call("GET", "/colleges")).body.find((c) => c.code === "HUM").onSale, 0);
});

// 분류: 교양·전공·일반선택을 먼저 나누고, 전공·일반선택만 단과대학으로 나눈다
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
  assert.equal(eng.onSale, 1); // 교양(공학수학)은 단과대학 집계에 들어가지 않는다
  assert.deepEqual(eng.byCategory, { MAJOR: 1, ELECTIVE: 0 });
  assert.equal(r.body.find((c) => c.code === "HUM").onSale, 0);
});

test("첫 화면 구분별 판매중 수: 교양 2, 전공 1, 일반선택 1", async () => {
  const r = await t.call("GET", "/categories");
  assert.deepEqual(r.body, [
    { code: "GENERAL", onSale: 2 },
    { code: "MAJOR", onSale: 1 },
    { code: "ELECTIVE", onSale: 1 },
  ]);
});

test("교양은 단과대학을 보내도 저장하지 않고, 학과도 비운다", async () => {
  const general = (await t.call("GET", "/listings?category=GENERAL")).body;
  assert.ok(general.every((l) => l.college === null && l.department === ""));
  const noCollege = await t.call("POST", "/listings", {
    token: seller.token,
    body: t.listingInput({ title: "교양 영어", college: "", category: "GENERAL", department: "영어영문" }),
  });
  assert.equal(noCollege.status, 201);
  assert.equal(noCollege.body.college, null);
  assert.equal(noCollege.body.department, "");
  await t.call("DELETE", `/listings/${noCollege.body.id}`, { token: seller.token });
});

test("목록 필터: 단과대학과 구분으로 좁힐 수 있다", async () => {
  const eng = await t.call("GET", "/listings?college=ENG");
  assert.deepEqual(eng.body.map((l) => l.title).sort(), ["자료구조"]);
  const engMajor = await t.call("GET", "/listings?college=ENG&category=MAJOR");
  assert.deepEqual(engMajor.body.map((l) => l.title), ["자료구조"]);
  const general = await t.call("GET", "/listings?category=GENERAL");
  assert.equal(general.body.length, 2);
  assert.equal(eng.body[0].college.name, "공과대학");
});

test("등록 검사: 전공·일반선택은 단과대학 필수, 구분은 필수이고 없는 값은 400", async () => {
  for (const over of [
    { college: "", category: "MAJOR" },
    { college: "", category: "ELECTIVE" },
    { college: "NOPE" },
    { category: "" },
    { category: "CORE" },
  ]) {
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

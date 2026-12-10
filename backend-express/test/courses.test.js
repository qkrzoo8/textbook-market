// 과목 목록과 과목 필터
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./helpers.js";
import { loadCourses } from "../src/db.js";

let t, seller;
before(async () => {
  t = await startServer();
  seller = await t.signup("seller@test.kr", "판매자");
  await t.createListing(seller.token, { title: "자료구조 책", college: "ENG", category: "MAJOR", course: "자료구조" });
  await t.createListing(seller.token, { title: "자료구조 책2", college: "ENG", category: "MAJOR", course: "자료구조" });
  await t.createListing(seller.token, { title: "OS 책", college: "ENG", category: "MAJOR", course: "운영체제" });
});
after(() => t.close());

test("과목 CSV가 서버 시작 시 불러와진다", () => {
  assert.ok(t.count("SELECT COUNT(*) AS n FROM courses") > 300);
});

test("과목 검색: 단과대학·구분·학과로 좁히고, 판매중 교재가 많은 과목이 먼저", async () => {
  const r = await t.call("GET", "/courses?college=ENG&category=MAJOR&department=컴퓨터인공지능학부");
  assert.equal(r.status, 200);
  assert.ok(r.body.every((c) => c.college.code === "ENG" && c.category === "MAJOR" && c.department === "컴퓨터인공지능학부"));
  assert.equal(r.body[0].name, "자료구조");
  assert.equal(r.body[0].onSale, 2);
  assert.equal(r.body[1].name, "운영체제");
});

test("과목 검색: 이름 검색과 잘못된 구분", async () => {
  const r = await t.call("GET", "/courses?q=미적분");
  assert.ok(r.body.length >= 2);
  assert.ok(r.body.every((c) => c.name.includes("미적분")));
  assert.equal((await t.call("GET", "/courses?category=X")).status, 400);
});

test("학과 목록: 단과대학의 학과를 중복 없이, 없는 단과대학은 404", async () => {
  const r = await t.call("GET", "/colleges/ENG/departments");
  assert.ok(r.body.includes("컴퓨터인공지능학부"));
  assert.equal(new Set(r.body).size, r.body.length);
  assert.equal((await t.call("GET", "/colleges/NOPE/departments")).status, 404);
});

test("목록 필터: 과목으로 정확히 좁힌다", async () => {
  const r = await t.call("GET", "/listings?college=ENG&course=" + encodeURIComponent("자료구조"));
  assert.equal(r.body.length, 2);
});

test("과목 CSV 다시 읽기: 이미 있는 과목은 건너뛰고, 잘못된 줄은 무시한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "courses-"));
  const file = join(dir, "c.csv");
  writeFileSync(file, "college,category,department,name\nENG,MAJOR,컴퓨터인공지능학부,자료구조\nENG,MAJOR,컴퓨터인공지능학부,새과목\nNOPE,MAJOR,,x\nENG,BAD,,y\n");
  assert.equal(loadCourses(t.db, file), 1);
  assert.equal(loadCourses(t.db, file), 0);
});

test("교양 과목: 단과대학과 상관없이 한 목록, 같은 이름은 한 번만", async () => {
  const all = (await t.call("GET", "/courses?category=GENERAL")).body;
  assert.ok(all.length > 0);
  assert.equal(new Set(all.map((c) => c.name)).size, all.length);
  const withCollege = (await t.call("GET", "/courses?category=GENERAL&college=ENG")).body;
  assert.deepEqual(withCollege.map((c) => c.name), all.map((c) => c.name));
});

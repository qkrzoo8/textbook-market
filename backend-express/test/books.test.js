// 표지 찾기: 외부 책 검색 API 는 가짜 fetch 로 대체해 검사한다
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);
const KAKAO_COVER = "https://search1.kakaocdn.net/thumb/R120x174.q85/?fname=os";
const GOOGLE_COVER = "http://books.google.com/books/content?id=abc&printsec=frontcover&img=1";

// 호출 기록을 남기는 가짜 외부 서버
function fakeFetch({ kakao = [], google = [], kakaoStatus = 200, cover = PNG, redirectTo } = {}) {
  const calls = [];
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fn = async (url, opts = {}) => {
    calls.push({ url: String(url), headers: opts.headers || {} });
    const u = new URL(url);
    if (u.hostname === "dapi.kakao.com") return json({ documents: kakao }, kakaoStatus);
    if (u.hostname === "www.googleapis.com") return json({ items: google });
    const res = new Response(cover, { status: 200, headers: { "Content-Type": "image/png" } });
    Object.defineProperty(res, "url", { value: redirectTo || String(url) });
    return res;
  };
  fn.calls = calls;
  return fn;
}
const kakaoDoc = { title: "운영체제", authors: ["Silberschatz"], publisher: "퍼스트북", isbn: "8970508821 9788970508825", thumbnail: KAKAO_COVER };
const googleItem = { volumeInfo: { title: "Operating System Concepts", authors: ["Silberschatz"], imageLinks: { thumbnail: GOOGLE_COVER }, industryIdentifiers: [{ type: "ISBN_13", identifier: "9781119800361" }] } };

let t;
afterEach(() => t?.close());

async function setup(opts, fakeOpts) {
  const fetchImpl = fakeFetch(fakeOpts);
  t = await startServer({ ...opts, fetchImpl });
  const seller = await t.signup("seller@test.kr", "판매자");
  const buyer = await t.signup("buyer@test.kr", "구매자");
  return { fetchImpl, seller, buyer };
}

test("책 검색: 카카오 키가 있으면 카카오로 찾고 키를 헤더로 보낸다", async () => {
  const { fetchImpl, seller } = await setup({ kakaoKey: "test-kakao-key" }, { kakao: [kakaoDoc] });
  const r = await t.call("GET", `/books/search?q=${encodeURIComponent("운영체제")}`, { token: seller.token });
  assert.equal(r.status, 200);
  assert.equal(r.body.source, "kakao");
  assert.deepEqual(r.body.items[0], { title: "운영체제", authors: ["Silberschatz"], publisher: "퍼스트북", isbn: "9788970508825", thumbnail: KAKAO_COVER });
  assert.equal(fetchImpl.calls[0].headers.Authorization, "KakaoAK test-kakao-key");
});

test("책 검색: 키가 없거나 카카오 결과가 없으면 Google Books, 표지 주소는 https 로", async () => {
  const first = await setup({}, { google: [googleItem] });
  let r = await t.call("GET", "/books/search?q=OS", { token: first.seller.token });
  assert.equal(r.body.source, "google");
  assert.ok(r.body.items[0].thumbnail.startsWith("https://books.google.com/"));
  assert.ok(first.fetchImpl.calls.every((c) => !c.url.includes("dapi.kakao.com")));
  await t.close();

  const { seller } = await setup({ kakaoKey: "k" }, { kakao: [], kakaoStatus: 401, google: [googleItem] });
  r = await t.call("GET", "/books/search?q=OS", { token: seller.token });
  assert.equal(r.body.source, "google");
  assert.equal(r.body.items.length, 1);
});

test("책 검색: 로그인 필요, 검색어 2~100자, 허용되지 않은 표지 주소는 결과에서 뺀다", async () => {
  const { seller } = await setup({ kakaoKey: "k" }, { kakao: [kakaoDoc, { ...kakaoDoc, title: "이상한 표지", thumbnail: "https://evil.example/a.png" }] });
  assert.equal((await t.call("GET", "/books/search?q=운영")).status, 401);
  assert.equal((await t.call("GET", "/books/search?q=a", { token: seller.token })).status, 400);
  const r = await t.call("GET", `/books/search?q=${encodeURIComponent("운영체제")}`, { token: seller.token });
  assert.deepEqual(r.body.items.map((b) => b.title), ["운영체제"]);
});

test("표지 저장: 판매자가 고른 표지가 사진으로 저장되고 대표 사진이 된다", async () => {
  const { seller } = await setup({ kakaoKey: "k" });
  const l = await t.createListing(seller.token);
  const r = await t.call("POST", `/listings/${l.id}/cover`, { token: seller.token, body: { url: KAKAO_COVER } });
  assert.equal(r.status, 201);
  const detail = (await t.call("GET", `/listings/${l.id}`)).body;
  assert.equal(detail.thumbnailUrl, r.body.url);
  const img = await t.raw(r.body.url);
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(PNG));
});

test("표지 저장: 허용 목록 밖 주소·내부 주소·다른 곳으로 리다이렉트는 거절한다", async () => {
  const { fetchImpl, seller } = await setup({}, { redirectTo: "https://evil.example/x" });
  const l = await t.createListing(seller.token);
  for (const url of ["https://evil.example/a.png", "http://127.0.0.1:8000/api/health", "https://search1.kakaocdn.net:8443/a", "file:///etc/passwd"]) {
    const r = await t.call("POST", `/listings/${l.id}/cover`, { token: seller.token, body: { url } });
    assert.equal(r.status, 400, url);
  }
  assert.equal(fetchImpl.calls.length, 0);
  const redirected = await t.call("POST", `/listings/${l.id}/cover`, { token: seller.token, body: { url: KAKAO_COVER } });
  assert.equal(redirected.status, 502);
  assert.equal(t.count("SELECT COUNT(*) n FROM listing_photos"), 0);
});

test("표지 저장: 판매자가 아니면 외부 요청 없이 403, 이미지가 아니면 415", async () => {
  const { fetchImpl, seller, buyer } = await setup({}, { cover: Buffer.from("<html>not image</html>") });
  const l = await t.createListing(seller.token);
  assert.equal((await t.call("POST", `/listings/${l.id}/cover`, { token: buyer.token, body: { url: KAKAO_COVER } })).status, 403);
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal((await t.call("POST", `/listings/${l.id}/cover`, { token: seller.token, body: { url: KAKAO_COVER } })).status, 415);
});

test("책 검색 서비스에 연결이 안 되면 502", async () => {
  const failing = async () => {
    throw new Error("network down");
  };
  t = await startServer({ kakaoKey: "k", fetchImpl: failing });
  const seller = await t.signup("seller@test.kr", "판매자");
  const r = await t.call("GET", "/books/search?q=운영체제", { token: seller.token });
  assert.equal(r.status, 502);
  assert.equal(r.body.code, "BOOK_SEARCH_FAILED");
});

test("표지 붙이기 작업: 사진 없는 글에만 첫 검색 결과 표지를 붙이고, 못 찾으면 건너뛴다", async () => {
  const { attachMissingCovers, createBooks } = await import("../src/books.js");
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.hostname === "dapi.kakao.com") {
      const q = u.searchParams.get("query");
      const docs = q.startsWith("운영체제") ? [kakaoDoc] : [];
      return new Response(JSON.stringify({ documents: docs }));
    }
    if (u.hostname === "www.googleapis.com") return new Response(JSON.stringify({ items: [] }));
    return new Response(PNG);
  };
  t = await startServer();
  const seller = await t.signup("seller@test.kr", "판매자");
  const os = await t.createListing(seller.token, { title: "운영체제 10판" });
  const unknown = await t.createListing(seller.token, { title: "세상에 없는 책" });
  const withPhoto = await t.createListing(seller.token, { title: "운영체제 9판" });
  await t.upload(seller.token, withPhoto.id, PNG);

  const logs = [];
  const r = await attachMissingCovers(t.db, createBooks({ kakaoKey: "k", fetchImpl }), { log: (m) => logs.push(m) });
  assert.deepEqual(r, { checked: 2, added: 1 });
  const photos = (id) => t.count("SELECT COUNT(*) n FROM listing_photos WHERE listing_id=?", id);
  assert.equal(photos(os.id), 1);
  assert.equal(photos(unknown.id), 0);
  assert.equal(photos(withPhoto.id), 1);
  assert.ok(logs.some((m) => m.includes("세상에 없는 책")));
  // 다시 돌려도 이미 붙인 글은 건드리지 않는다
  assert.deepEqual(await attachMissingCovers(t.db, createBooks({ kakaoKey: "k", fetchImpl })), { checked: 1, added: 0 });
});

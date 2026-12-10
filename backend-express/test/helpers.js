// 테스트용 서버: 매 테스트 파일마다 메모리 DB로 새 앱을 띄우고 실제 HTTP로 호출한다.
process.env.NODE_ENV = "test";
import { openDb } from "../src/db.js";
import { createApp } from "../src/app.js";
import { createUserRepo } from "../src/users.js";

export const SECRET = "a".repeat(64);
export const PASSWORD = "Test!Pass2026";

export async function startServer({ clock, kakaoKey, fetchImpl } = {}) {
  const db = openDb(":memory:");
  const app = createApp({ db, jwtSecret: SECRET, tokenTtl: 600, clock, kakaoKey, fetchImpl });
  const server = await new Promise((ok) => {
    const s = app.listen(0, "127.0.0.1", () => ok(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function call(method, path, { token, body, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  }

  async function signup(email, name = email.split("@")[0], password = PASSWORD) {
    const r = await call("POST", "/auth/signup", { body: { email, name, password } });
    if (r.status !== 201) throw new Error(`signup failed ${r.status} ${JSON.stringify(r.body)}`);
    return { token: r.body.accessToken, user: r.body.user };
  }

  async function makeAdmin(email) {
    createUserRepo(db).create({ email, name: "관리자", password: PASSWORD, role: "ADMIN" });
    const r = await call("POST", "/auth/login", { body: { email, password: PASSWORD } });
    return { token: r.body.accessToken, user: r.body.user };
  }

  const listingInput = (over = {}) => ({
    title: "운영체제 10판",
    author: "Silberschatz",
    course: "운영체제",
    college: "ENG",
    category: "MAJOR",
    department: "컴퓨터인공지능학부",
    condition: "B",
    price: 20000,
    description: "",
    ...over,
  });

  async function createListing(token, over) {
    const r = await call("POST", "/listings", { token, body: listingInput(over) });
    if (r.status !== 201) throw new Error(`listing failed ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
  async function requestBuy(token, listingId, message = "") {
    return call("POST", `/listings/${listingId}/requests`, { token, body: { message } });
  }

  // 사진 올리기: JSON 이 아니라 파일 바이트를 본문 그대로 보낸다
  async function upload(token, listingId, buf, type = "image/png") {
    const res = await fetch(`${base}/listings/${listingId}/photos`, {
      method: "POST",
      headers: { "Content-Type": type, ...(token && { Authorization: `Bearer ${token}` }) },
      body: buf,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  const raw = (path) => fetch(base.replace(/\/api$/, "") + path);

  const count = (sql, ...args) => db.prepare(sql).get(...args).n;

  return {
    db,
    call,
    signup,
    makeAdmin,
    listingInput,
    createListing,
    requestBuy,
    upload,
    raw,
    count,
    close: () => new Promise((ok) => server.close(ok)),
  };
}

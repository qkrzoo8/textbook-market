// Express API. 라우트 → 입력 검사 → market 서비스(업무 규칙) → SQLite 순서로 처리한다.
import express from "express";
import { ApiError } from "./errors.js";
import { createUserRepo } from "./users.js";
import { createAuth } from "./auth.js";
import { createMarket, LISTING_STATUS, CATEGORIES } from "./market.js";
import { createIdempotency } from "./idempotency.js";
import { createReports, REPORT_REASONS, REPORT_STATUS } from "./reports.js";
import { createReviews } from "./reviews.js";
import { createMessages } from "./messages.js";
import { createPhotos, MAX_PHOTO_BYTES } from "./photos.js";
import { createBooks, COVER_IMG_SRC } from "./books.js";
import { createCourses } from "./courses.js";
import { createNotifications } from "./notifications.js";
import { createFavorites } from "./favorites.js";
import { createLoginThrottle } from "./throttle.js";
import { createAdmin } from "./admin.js";
import { parseBody, idParam } from "./validate.js";

const LISTING_SPEC = {
  title: { type: "string", required: true, max: 100, label: "교재명" },
  author: { type: "string", max: 60, default: "", label: "저자" },
  course: { type: "string", max: 60, default: "", label: "과목명" },
  // 교양은 단과대학과 상관없으므로 비워도 된다 (전공·일반선택은 market.js 에서 필수 검사)
  college: { type: "string", max: 10, default: "", label: "단과대학" },
  category: { type: "enum", values: CATEGORIES, required: true, label: "구분(교양/전공/일반선택)" },
  department: { type: "string", max: 40, default: "", label: "학과" },
  condition: { type: "enum", values: ["A", "B", "C"], required: true, label: "상태 등급" },
  price: { type: "int", min: 0, max: 1000000, required: true, label: "가격" },
  description: { type: "string", max: 2000, default: "", label: "설명" },
};

export function createApp({ db, jwtSecret, tokenTtl, clock, log = false, kakaoKey = "", fetchImpl } = {}) {
  const users = createUserRepo(db);
  const auth = createAuth({ users, secretHex: jwtSecret, ttl: tokenTtl });
  const market = createMarket(db);
  const idempotent = createIdempotency(db);
  const reports = createReports(db);
  const reviews = createReviews(db);
  const messages = createMessages(db);
  const photos = createPhotos(db);
  const books = createBooks({ kakaoKey, fetchImpl });
  const courses = createCourses(db);
  const notifications = createNotifications(db);
  const favorites = createFavorites(db);
  const throttle = createLoginThrottle(db, { clock });
  const admin = createAdmin(db);

  const app = express();
  app.disable("x-powered-by");
  // 기본 보안 헤더: MIME 추측 금지, 다른 사이트 iframe 삽입 금지, 외부 스크립트 차단
  app.use((_, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": `default-src 'self'; img-src 'self' data: blob: ${COVER_IMG_SRC}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`,
    });
    next();
  });
  app.use(express.json({ limit: "64kb" }));
  // 요청 기록: 방법, 경로, 상태 코드, 처리 시간 (배포 환경에서 journalctl 로 확인)
  if (log)
    app.use((req, res, next) => {
      const start = process.hrtime.bigint();
      res.on("finish", () => {
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms`);
      });
      next();
    });
  const api = express.Router();

  // 배포 확인용: DB 연결까지 확인한다
  const startedAt = Date.now();
  api.get("/health", (_, res) => {
    const ok = db.prepare("SELECT 1 AS ok").get().ok === 1;
    res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "db_error", uptimeSec: Math.round((Date.now() - startedAt) / 1000) });
  });

  // ---------- 인증 ----------
  api.post("/auth/signup", (req, res) => {
    const input = parseBody(req.body, {
      email: { type: "string", required: true, max: 254, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, label: "이메일" },
      name: { type: "string", required: true, min: 2, max: 20, label: "이름" },
      password: { type: "string", required: true, min: 8, max: 72, raw: true, label: "비밀번호" },
    });
    const user = users.create({ ...input, email: input.email.toLowerCase() });
    res.status(201).json({ accessToken: auth.issueToken(user), expiresIn: auth.ttl, user });
  });

  api.post("/auth/login", (req, res) => {
    const input = parseBody(req.body, {
      email: { type: "string", required: true, max: 254, label: "이메일" },
      password: { type: "string", required: true, max: 72, raw: true, label: "비밀번호" },
    });
    const email = input.email.toLowerCase();
    throttle.check(email);
    const user = users.verify(email, input.password);
    if (!user) {
      throttle.fail(email);
      throw new ApiError(401, "INVALID_CREDENTIALS", "이메일 또는 비밀번호를 확인하세요.");
    }
    throttle.succeed(email);
    if (user.suspended) throw new ApiError(403, "ACCOUNT_SUSPENDED", "이용이 정지된 계정입니다. 관리자에게 문의하세요.");
    res.json({ accessToken: auth.issueToken(user), expiresIn: auth.ttl, user });
  });

  api.get("/me", (req, res) => res.json(auth.currentUser(req)));
  api.patch("/me", (req, res) => {
    const user = auth.currentUser(req);
    const input = parseBody(req.body, { name: { type: "string", required: true, min: 2, max: 20, label: "이름" } });
    res.json(users.rename(user.id, input.name));
  });
  api.post("/me/password", (req, res) => {
    const user = auth.currentUser(req);
    const input = parseBody(req.body, {
      currentPassword: { type: "string", required: true, max: 72, raw: true, label: "현재 비밀번호" },
      newPassword: { type: "string", required: true, min: 8, max: 72, raw: true, label: "새 비밀번호" },
    });
    users.changePassword(user.id, input.currentPassword, input.newPassword);
    res.status(204).end();
  });
  api.get("/me/listings", (req, res) => res.json(market.myListings(auth.currentUser(req))));
  api.get("/me/requests", (req, res) => res.json(market.myRequests(auth.currentUser(req))));

  // ---------- 알림 ----------
  api.get("/me/notifications", (req, res) =>
    res.json(notifications.list(auth.currentUser(req), { unreadOnly: req.query.unread === "1" })),
  );
  api.get("/me/notifications/unread-count", (req, res) =>
    res.json({ count: notifications.unreadCount(auth.currentUser(req)) }),
  );
  api.post("/me/notifications/read-all", (req, res) => res.json(notifications.markAllRead(auth.currentUser(req))));
  api.post("/me/notifications/:id/read", (req, res) =>
    res.json(notifications.markRead(idParam(req.params.id), auth.currentUser(req))),
  );

  // ---------- 판매글 ----------
  api.get("/listings", (req, res) => {
    const viewer = auth.optionalUser(req);
    const status = typeof req.query.status === "string" ? req.query.status : "";
    if (status && !LISTING_STATUS.includes(status)) throw new ApiError(400, "BAD_INPUT", "status 값이 올바르지 않습니다.");
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 50) : "";
    const college = typeof req.query.college === "string" ? req.query.college : "";
    const category = typeof req.query.category === "string" ? req.query.category : "";
    if (category && !CATEGORIES.includes(category)) throw new ApiError(400, "BAD_INPUT", "category 값이 올바르지 않습니다.");
    const course = typeof req.query.course === "string" ? req.query.course.trim().slice(0, 60) : "";
    const int = (k, min, max, def) => {
      if (req.query[k] === undefined || req.query[k] === "") return def;
      const n = Number(req.query[k]);
      if (!Number.isSafeInteger(n) || n < min || n > max) throw new ApiError(400, "BAD_INPUT", `${k} 값이 올바르지 않습니다.`);
      return n;
    };
    const minPrice = int("minPrice", 0, 1000000, undefined);
    const maxPrice = int("maxPrice", 0, 1000000, undefined);
    if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice)
      throw new ApiError(400, "BAD_INPUT", "최소 가격이 최대 가격보다 큽니다.");
    const sort = typeof req.query.sort === "string" ? req.query.sort : "latest";
    if (!["latest", "price_asc", "price_desc", "popular"].includes(sort)) throw new ApiError(400, "BAD_INPUT", "sort 값이 올바르지 않습니다.");
    const page = int("page", 1, 10000, 1);
    const size = int("size", 1, 50, 20);
    const result = market.listListings(
      { q, status, college, category, course, minPrice, maxPrice, sort, page, size, includeHidden: req.query.includeHidden === "1" },
      viewer,
    );
    // 응답 본문은 배열 그대로 두고, 전체 개수는 헤더로 알려준다
    res.set("X-Total-Count", String(result.total)).json(result.items);
  });

  api.get("/categories", (_, res) => res.json(market.categories()));
  api.get("/colleges", (_, res) => res.json(market.colleges()));
  api.get("/colleges/:code/departments", (req, res) => res.json(courses.departments(String(req.params.code))));
  api.get("/courses", (req, res) => {
    const str = (k, max = 40) => (typeof req.query[k] === "string" ? req.query[k].trim().slice(0, max) : "");
    const category = str("category");
    if (category && !CATEGORIES.includes(category)) throw new ApiError(400, "BAD_INPUT", "category 값이 올바르지 않습니다.");
    res.json(courses.search({ college: str("college"), category, department: str("department"), q: str("q") }));
  });

  api.get("/listings/:id", (req, res) => res.json(market.getListing(idParam(req.params.id), auth.optionalUser(req))));
  api.get("/listings/:id/events", (req, res) =>
    res.json(market.events(idParam(req.params.id), auth.optionalUser(req))),
  );

  api.post("/listings", (req, res) => {
    const user = auth.currentUser(req);
    const input = parseBody(req.body, LISTING_SPEC);
    idempotent(req, res, user, "POST /listings", () => {
      const listing = market.createListing(input, user);
      res.location(`/api/listings/${listing.id}`);
      return { status: 201, body: listing };
    });
  });

  api.put("/listings/:id", (req, res) => {
    const user = auth.currentUser(req);
    const id = idParam(req.params.id);
    res.json(market.updateListing(id, parseBody(req.body, LISTING_SPEC), user));
  });

  api.delete("/listings/:id", (req, res) => {
    const user = auth.currentUser(req);
    market.deleteListing(idParam(req.params.id), user);
    res.status(204).end();
  });

  api.post("/listings/:id/withdraw", (req, res) =>
    res.json(market.withdraw(idParam(req.params.id), auth.currentUser(req))),
  );
  api.post("/listings/:id/release", (req, res) =>
    res.json(market.release(idParam(req.params.id), auth.currentUser(req))),
  );
  api.post("/listings/:id/complete", (req, res) =>
    res.json(market.complete(idParam(req.params.id), auth.currentUser(req))),
  );

  // ---------- 구매 요청 ----------
  api.get("/listings/:id/requests", (req, res) =>
    res.json(market.listRequests(idParam(req.params.id), auth.currentUser(req))),
  );

  api.post("/listings/:id/requests", (req, res) => {
    const user = auth.currentUser(req);
    const id = idParam(req.params.id);
    const input = parseBody(req.body ?? {}, { message: { type: "string", max: 300, default: "", label: "메시지" } });
    idempotent(req, res, user, `POST /listings/${id}/requests`, () => ({
      status: 201,
      body: market.createRequest(id, input, user),
    }));
  });

  api.post("/requests/:id/accept", (req, res) =>
    res.json(market.acceptRequest(idParam(req.params.id), auth.currentUser(req))),
  );
  api.post("/requests/:id/reject", (req, res) =>
    res.json(market.rejectRequest(idParam(req.params.id), auth.currentUser(req))),
  );
  api.post("/requests/:id/cancel", (req, res) =>
    res.json(market.cancelRequest(idParam(req.params.id), auth.currentUser(req))),
  );

  // ---------- 찜 ----------
  api.put("/listings/:id/favorite", (req, res) => res.json(favorites.add(idParam(req.params.id), auth.currentUser(req))));
  api.delete("/listings/:id/favorite", (req, res) =>
    res.json(favorites.remove(idParam(req.params.id), auth.currentUser(req))),
  );
  api.get("/me/favorites", (req, res) => {
    const user = auth.currentUser(req);
    res.json(market.listByIds(favorites.listingIds(user.id), user));
  });

  // ---------- 교재 사진 ----------
  // 본문에 사진 파일을 그대로 보낸다 (multipart 대신 한 장씩). 형식은 서비스에서 파일 내용으로 확인.
  const rawPhoto = express.raw({ type: () => true, limit: MAX_PHOTO_BYTES });
  api.post("/listings/:id/photos", (req, res, next) => {
    auth.currentUser(req); // 로그인하지 않았으면 본문을 읽기 전에 401
    next();
  }, rawPhoto, (req, res) => {
    res.status(201).json(photos.add(idParam(req.params.id), req.body, auth.currentUser(req)));
  });
  api.delete("/listings/:id/photos/:photoId", (req, res) => {
    photos.remove(idParam(req.params.id), idParam(req.params.photoId), auth.currentUser(req));
    res.status(204).end();
  });
  api.get("/photos/:id", (req, res) => {
    const p = photos.get(idParam(req.params.id));
    res.set({ "Content-Type": p.mime, "Cache-Control": "public, max-age=86400" }).send(Buffer.from(p.data));
  });

  // ---------- 책 표지 찾기 ----------
  api.get("/books/search", async (req, res) => {
    auth.currentUser(req);
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q.length < 2 || q.length > 100) throw new ApiError(400, "BAD_INPUT", "검색어는 2~100자로 입력하세요.");
    try {
      res.json(await books.search(q));
    } catch (e) {
      if (e.reasons) console.error("책 검색 실패:", e.reasons.join(" / "));
      throw e;
    }
  });
  api.post("/listings/:id/cover", async (req, res) => {
    const user = auth.currentUser(req);
    const id = idParam(req.params.id);
    const input = parseBody(req.body, { url: { type: "string", required: true, max: 500, label: "표지 주소" } });
    photos.assertCanEdit(id, user);
    const buf = await books.fetchCover(input.url);
    res.status(201).json(photos.add(id, buf, user));
  });

  // ---------- 쪽지 ----------
  api.get("/me/messages", (req, res) => res.json(messages.inbox(auth.currentUser(req))));
  api.get("/me/messages/unread-count", (req, res) => res.json({ count: messages.unreadCount(auth.currentUser(req)) }));
  api.get("/requests/:id/messages", (req, res) =>
    res.json(messages.list(idParam(req.params.id), auth.currentUser(req))),
  );
  api.post("/requests/:id/messages", (req, res) => {
    const user = auth.currentUser(req);
    const input = parseBody(req.body, { body: { type: "string", required: true, max: 500, label: "쪽지" } });
    res.status(201).json(messages.send(idParam(req.params.id), input.body, user));
  });

  // ---------- 거래 후기 ----------
  api.post("/requests/:id/review", (req, res) => {
    const user = auth.currentUser(req);
    const input = parseBody(req.body, {
      rating: { type: "int", min: 1, max: 5, required: true, label: "평점" },
      comment: { type: "string", max: 300, default: "", label: "후기" },
    });
    res.status(201).json(reviews.create(idParam(req.params.id), input, user));
  });

  api.get("/users/:id/reviews", (req, res) => res.json(reviews.forSeller(idParam(req.params.id))));

  // ---------- 신고 ----------
  api.post("/listings/:id/reports", (req, res) => {
    const user = auth.currentUser(req);
    const input = parseBody(req.body, {
      reason: { type: "enum", values: REPORT_REASONS, required: true, label: "신고 사유" },
      detail: { type: "string", max: 500, default: "", label: "상세 내용" },
    });
    res.status(201).json(reports.create(idParam(req.params.id), input, user));
  });

  // ---------- 관리자 ----------
  api.patch("/admin/listings/:id/visibility", (req, res) => {
    const user = auth.currentUser(req);
    auth.requireAdmin(user);
    const input = parseBody(req.body, {
      hidden: { type: "bool", required: true, label: "숨김 여부" },
      reason: { type: "string", max: 200, default: "", label: "사유" },
    });
    res.json(market.setHidden(idParam(req.params.id), input, user));
  });

  const adminUser = (req) => {
    const user = auth.currentUser(req);
    auth.requireAdmin(user);
    return user;
  };
  api.get("/admin/users", (req, res) => {
    adminUser(req);
    res.json(admin.users({ q: typeof req.query.q === "string" ? req.query.q.trim().slice(0, 50) : "" }));
  });
  api.patch("/admin/users/:id/suspension", (req, res) => {
    const me = adminUser(req);
    const input = parseBody(req.body, { suspended: { type: "bool", required: true, label: "정지 여부" } });
    res.json(admin.setSuspended(idParam(req.params.id), input.suspended, me));
  });
  api.get("/admin/stats", (req, res) => {
    adminUser(req);
    res.json(admin.stats());
  });

  api.get("/admin/reports", (req, res) => {
    auth.requireAdmin(auth.currentUser(req));
    const status = typeof req.query.status === "string" ? req.query.status : "";
    if (status && !REPORT_STATUS.includes(status)) throw new ApiError(400, "BAD_INPUT", "status 값이 올바르지 않습니다.");
    res.json(reports.list({ status }));
  });

  const NOTE_SPEC = { note: { type: "string", max: 200, default: "", label: "처리 메모" } };
  api.post("/admin/reports/:id/resolve", (req, res) => {
    const user = auth.currentUser(req);
    auth.requireAdmin(user);
    res.json(reports.resolve(idParam(req.params.id), parseBody(req.body ?? {}, NOTE_SPEC), user));
  });
  api.post("/admin/reports/:id/dismiss", (req, res) => {
    const user = auth.currentUser(req);
    auth.requireAdmin(user);
    res.json(reports.dismiss(idParam(req.params.id), parseBody(req.body ?? {}, NOTE_SPEC), user));
  });

  api.use((_, res) => res.status(404).json({ code: "NOT_FOUND", message: "API 경로가 없습니다." }));
  app.use("/api", api);

  // 오류 응답 형식 { code, message } 는 과제 2와 동일하게 유지
  app.use((error, req, res, next) => {
    // 본문이 너무 크면(JSON 64KB, 사진 5MB) body-parser 가 entity.too.large 를 던진다
    if (error.type === "entity.too.large")
      error = new ApiError(413, "PAYLOAD_TOO_LARGE", "보낸 내용이 너무 큽니다. 사진은 한 장에 5MB까지입니다.");
    const status =
      error instanceof ApiError ? error.status : error.type === "entity.parse.failed" ? 400 : 500;
    if (status === 500) console.error(error);
    if (status === 401) res.set("WWW-Authenticate", "Bearer");
    res.status(status).json({
      code: error instanceof ApiError ? error.code : status === 400 ? "BAD_INPUT" : "INTERNAL_ERROR",
      message:
        status === 500
          ? "처리 중 오류가 발생해 변경 내용을 저장하지 않았습니다. 잠시 후 다시 시도하세요."
          : status === 400 && !(error instanceof ApiError)
            ? "JSON 형식이 올바르지 않습니다."
            : error.message,
    });
  });
  return app;
}

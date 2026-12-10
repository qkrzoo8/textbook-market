// 중고 교재 거래의 업무 규칙과 상태 전이.
// 모든 상태 변경은 "인증 → 존재/공개 여부 → 권한 → 상태·조건 → 저장" 순서로 검사한다.
import { ApiError } from "./errors.js";
import { transaction, now, likePattern } from "./db.js";
import { failpoint } from "./failpoints.js";
import { createNotifications } from "./notifications.js";

export const LISTING_STATUS = ["ON_SALE", "RESERVED", "SOLD", "WITHDRAWN"];
export const REQUEST_STATUS = ["PENDING", "ACCEPTED", "REJECTED", "CANCELED", "COMPLETED"];

const notFound = (what = "교재를") => new ApiError(404, "NOT_FOUND", `${what} 찾을 수 없습니다.`);
const forbidden = (msg) => new ApiError(403, "FORBIDDEN", msg);
const invalidState = (msg) => new ApiError(409, "INVALID_STATE", msg);

// 판매글 조회의 공통 SELECT (판매자 이름, 대기 요청 수, 판매자 평점 포함)
const LISTING_SELECT = `SELECT l.*, u.name AS seller_name, c.code AS college_code, c.name AS college_name,
       (SELECT COUNT(*) FROM purchase_requests r WHERE r.listing_id = l.id AND r.status = 'PENDING') AS pending_count,
       (SELECT ROUND(AVG(v.rating), 1) FROM reviews v WHERE v.seller_id = l.seller_id) AS seller_rating,
       (SELECT COUNT(*) FROM reviews v WHERE v.seller_id = l.seller_id) AS seller_review_count,
       (SELECT COUNT(*) FROM favorites f WHERE f.listing_id = l.id) AS favorite_count,
       (SELECT MIN(p.id) FROM listing_photos p WHERE p.listing_id = l.id) AS thumb_id
  FROM listings l JOIN users u ON u.id = l.seller_id LEFT JOIN colleges c ON c.id = l.college_id`;

export const CATEGORIES = ["GENERAL", "MAJOR", "ELECTIVE"];

export function createMarket(db) {
  const notes = createNotifications(db);
  const pendingBuyers = db.prepare(
    "SELECT buyer_id FROM purchase_requests WHERE listing_id = ? AND status = 'PENDING' AND id <> ?",
  );
  const q = {
    listing: db.prepare(
      `${LISTING_SELECT} WHERE l.id = ?`,
    ),
    request: db.prepare(
      `SELECT r.*, u.name AS buyer_name FROM purchase_requests r JOIN users u ON u.id = r.buyer_id WHERE r.id = ?`,
    ),
    setListingStatus: db.prepare(
      "UPDATE listings SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
    ),
    setRequestStatus: db.prepare(
      "UPDATE purchase_requests SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
    ),
    rejectOtherPending: db.prepare(
      "UPDATE purchase_requests SET status = 'REJECTED', updated_at = ? WHERE listing_id = ? AND status = 'PENDING' AND id <> ?",
    ),
    rejectAllPending: db.prepare(
      "UPDATE purchase_requests SET status = 'REJECTED', updated_at = ? WHERE listing_id = ? AND status = 'PENDING'",
    ),
    acceptedFor: db.prepare(
      "SELECT * FROM purchase_requests WHERE listing_id = ? AND status = 'ACCEPTED'",
    ),
    event: db.prepare(
      "INSERT INTO listing_events(listing_id, actor_id, action, detail, created_at) VALUES (?,?,?,?,?)",
    ),
  };

  // 조건부 UPDATE: 예상한 상태일 때만 바뀌며, 바뀐 행이 없으면 다른 요청이 먼저 상태를 바꾼 것이다
  function mustChange(result, message) {
    if (Number(result.changes) !== 1) throw invalidState(message);
  }
  const log = (listingId, actorId, action, detail = "") => q.event.run(listingId, actorId, action, detail, now());

  function shapeListing(row, viewer) {
    const isOwner = viewer && viewer.id === row.seller_id;
    const isAdmin = viewer?.role === "ADMIN";
    return {
      id: row.id,
      sellerId: row.seller_id,
      sellerName: row.seller_name,
      sellerRating: row.seller_rating,
      sellerReviewCount: row.seller_review_count,
      title: row.title,
      author: row.author,
      course: row.course,
      college: row.college_code ? { code: row.college_code, name: row.college_name } : null,
      category: row.category,
      department: row.department,
      condition: row.condition,
      price: row.price,
      description: row.description,
      status: row.status,
      hidden: Boolean(row.hidden),
      hiddenReason: isOwner || isAdmin ? row.hidden_reason : undefined,
      pendingCount: row.pending_count,
      favoriteCount: row.favorite_count,
      thumbnailUrl: row.thumb_id ? `/api/photos/${row.thumb_id}` : null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  const reviewOf = db.prepare("SELECT id, rating FROM reviews WHERE request_id = ?");
  function shapeRequest(r) {
    const review = r.status === "COMPLETED" ? reviewOf.get(r.id) : null;
    return {
      review: review ? { id: review.id, rating: review.rating } : null,
      id: r.id,
      listingId: r.listing_id,
      buyerId: r.buyer_id,
      buyerName: r.buyer_name,
      message: r.message,
      status: r.status,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      ...(r.listing_title !== undefined && {
        listing: { title: r.listing_title, price: r.listing_price, status: r.listing_status, sellerName: r.seller_name },
      }),
    };
  }

  // 단과대학 코드 → id. 없는 코드는 입력 오류.
  const collegeByCode = db.prepare("SELECT id FROM colleges WHERE code = ?");
  // 교양(GENERAL)은 단과대학에 속하지 않는다: 단과대학·학과를 비워 저장. 전공·일반선택은 단과대학 필수.
  function placement(input) {
    if (input.category === "GENERAL") return { collegeId: null, department: "" };
    if (!input.college) throw new ApiError(400, "BAD_INPUT", "전공·일반선택 교재는 단과대학을 골라야 합니다.");
    return { collegeId: collegeId(input.college), department: input.department };
  }
  function collegeId(code) {
    const c = collegeByCode.get(code);
    if (!c) throw new ApiError(400, "BAD_INPUT", "단과대학 값이 올바르지 않습니다.");
    return c.id;
  }

  // 숨김 처리된 교재는 판매자와 관리자만 볼 수 있다. 다른 사람에게는 없는 것처럼 404.
  function loadListing(id, viewer) {
    const row = q.listing.get(id);
    if (!row) throw notFound();
    if (row.hidden && !(viewer && (viewer.id === row.seller_id || viewer.role === "ADMIN"))) throw notFound();
    return row;
  }
  function assertSeller(row, user, what) {
    if (row.seller_id !== user.id) throw forbidden(`판매자 본인만 ${what}할 수 있습니다.`);
  }
  function loadRequest(id) {
    const r = q.request.get(id);
    if (!r) throw notFound("구매 요청을");
    return r;
  }

  return {
    // ---------- 조회 ----------
    listListings(
      { q: keyword = "", status = "", college = "", category = "", course = "", minPrice, maxPrice, sort = "latest", page = 1, size = 200, includeHidden = false } = {},
      viewer,
    ) {
      const where = [];
      const args = [];
      if (!(includeHidden && viewer?.role === "ADMIN")) where.push("l.hidden = 0");
      if (status) {
        where.push("l.status = ?");
        args.push(status);
      }
      if (college) {
        where.push("c.code = ?");
        args.push(college);
      }
      if (category) {
        where.push("l.category = ?");
        args.push(category);
      }
      if (course) {
        where.push("l.course = ?");
        args.push(course);
      }
      if (minPrice !== undefined) {
        where.push("l.price >= ?");
        args.push(minPrice);
      }
      if (maxPrice !== undefined) {
        where.push("l.price <= ?");
        args.push(maxPrice);
      }
      if (keyword) {
        where.push("(l.title LIKE ? ESCAPE '\\' OR l.course LIKE ? ESCAPE '\\' OR l.author LIKE ? ESCAPE '\\')");
        const like = likePattern(keyword);
        args.push(like, like, like);
      }
      const whereSql = where.length ? "WHERE " + where.join(" AND ") : "";
      const ORDER = {
        latest: "l.id DESC",
        price_asc: "l.price ASC, l.id DESC",
        price_desc: "l.price DESC, l.id DESC",
        popular: "favorite_count DESC, l.id DESC",
      };
      const total = db
        .prepare(
          `SELECT COUNT(*) AS n FROM listings l JOIN users u ON u.id = l.seller_id
             LEFT JOIN colleges c ON c.id = l.college_id ${whereSql}`,
        )
        .get(...args).n;
      // 판매중 → 예약중 → 종료 순으로 먼저 묶고, 그 안에서 선택한 정렬
      const rows = db
        .prepare(
          `${LISTING_SELECT} ${whereSql}
            ORDER BY CASE l.status WHEN 'ON_SALE' THEN 0 WHEN 'RESERVED' THEN 1 ELSE 2 END, ${ORDER[sort] ?? ORDER.latest}
            LIMIT ? OFFSET ?`,
        )
        .all(...args, size, (page - 1) * size);
      return { items: rows.map((r) => shapeListing(r, viewer)), total };
    },

    // 단과대학별 판매중 교재 수 (구분별 포함). 목록 첫 화면의 단과대학 카드에 쓴다.
    // 첫 화면: 교양·전공·일반선택별 판매중 권수
    categories() {
      const n = Object.fromEntries(
        db
          .prepare("SELECT category, COUNT(*) AS n FROM listings WHERE status = 'ON_SALE' AND hidden = 0 GROUP BY category")
          .all()
          .map((r) => [r.category, r.n]),
      );
      return CATEGORIES.map((code) => ({ code, onSale: n[code] ?? 0 }));
    },

    // 전공·일반선택을 고른 뒤 보여줄 단과대학별 판매중 권수 (교양은 단과대학이 없으므로 제외)
    colleges() {
      const rows = db
        .prepare(
          `SELECT c.code, c.name,
                  COUNT(l.id) AS on_sale,
                  SUM(l.category = 'MAJOR') AS major,
                  SUM(l.category = 'ELECTIVE') AS elective
             FROM colleges c
             LEFT JOIN listings l ON l.college_id = c.id AND l.status = 'ON_SALE' AND l.hidden = 0 AND l.category <> 'GENERAL'
            GROUP BY c.id ORDER BY c.sort_order, c.id`,
        )
        .all();
      return rows.map((r) => ({
        code: r.code,
        name: r.name,
        onSale: r.on_sale,
        byCategory: { MAJOR: r.major ?? 0, ELECTIVE: r.elective ?? 0 },
      }));
    },

    // 주어진 id 순서대로 (숨김 글은 볼 수 있는 사람에게만)
    listByIds(ids, viewer) {
      const out = [];
      for (const id of ids) {
        const row = q.listing.get(id);
        if (row && (!row.hidden || viewer.id === row.seller_id || viewer.role === "ADMIN")) out.push(shapeListing(row, viewer));
      }
      return out;
    },

    myListings(user) {
      return db
        .prepare(
          `${LISTING_SELECT} WHERE l.seller_id = ? ORDER BY l.id DESC`,
        )
        .all(user.id)
        .map((r) => shapeListing(r, user));
    },

    getListing(id, viewer) {
      const row = loadListing(id, viewer);
      const listing = shapeListing(row, viewer);
      listing.photos = db
        .prepare("SELECT id FROM listing_photos WHERE listing_id = ? ORDER BY id")
        .all(id)
        .map((p) => ({ id: p.id, url: `/api/photos/${p.id}` }));
      if (viewer) {
        const mine = db
          .prepare(
            `SELECT r.*, u.name AS buyer_name FROM purchase_requests r JOIN users u ON u.id = r.buyer_id
              WHERE r.listing_id = ? AND r.buyer_id = ? ORDER BY r.id DESC LIMIT 1`,
          )
          .get(id, viewer.id);
        listing.myRequest = mine ? shapeRequest(mine) : null;
        listing.favorited = Boolean(db.prepare("SELECT 1 FROM favorites WHERE user_id=? AND listing_id=?").get(viewer.id, id));
      }
      return listing;
    },

    events(id, viewer) {
      loadListing(id, viewer);
      return db
        .prepare(
          `SELECT e.id, e.action, e.detail, e.created_at AS createdAt, u.name AS actorName
             FROM listing_events e JOIN users u ON u.id = e.actor_id WHERE e.listing_id = ? ORDER BY e.id`,
        )
        .all(id)
        .map((e) => ({ ...e }));
    },

    // 판매자/관리자는 모든 요청, 그 외 로그인 사용자는 자기 요청만 본다
    listRequests(listingId, user) {
      const row = loadListing(listingId, user);
      const all = row.seller_id === user.id || user.role === "ADMIN";
      return db
        .prepare(
          `SELECT r.*, u.name AS buyer_name FROM purchase_requests r JOIN users u ON u.id = r.buyer_id
            WHERE r.listing_id = ? ${all ? "" : "AND r.buyer_id = ?"} ORDER BY r.id`,
        )
        .all(...(all ? [listingId] : [listingId, user.id]))
        .map(shapeRequest);
    },

    myRequests(user) {
      return db
        .prepare(
          `SELECT r.*, b.name AS buyer_name, l.title AS listing_title, l.price AS listing_price,
                  l.status AS listing_status, s.name AS seller_name
             FROM purchase_requests r
             JOIN users b ON b.id = r.buyer_id
             JOIN listings l ON l.id = r.listing_id
             JOIN users s ON s.id = l.seller_id
            WHERE r.buyer_id = ? ORDER BY r.id DESC`,
        )
        .all(user.id)
        .map(shapeRequest);
    },

    // ---------- 판매글 등록·수정·삭제 ----------
    createListing(input, user) {
      const p = placement(input);
      return transaction(db, () => {
        const t = now();
        const r = db
          .prepare(
            `INSERT INTO listings(seller_id,title,author,course,condition,price,description,college_id,category,department,status,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,'ON_SALE',?,?)`,
          )
          .run(user.id, input.title, input.author, input.course, input.condition, input.price, input.description,
            p.collegeId, input.category, p.department, t, t);
        const id = Number(r.lastInsertRowid);
        log(id, user.id, "CREATE", `${input.price.toLocaleString("ko-KR")}원에 판매 등록`);
        return shapeListing(q.listing.get(id), user);
      });
    },

    // 판매중일 때만 수정 가능. 예약 이후에는 구매자와 합의한 조건이 바뀌면 안 되기 때문.
    updateListing(id, input, user) {
      const row = loadListing(id, user);
      assertSeller(row, user, "수정");
      if (row.status !== "ON_SALE") throw invalidState("판매중인 교재만 수정할 수 있습니다.");
      const p = placement(input);
      return transaction(db, () => {
        const r = db
          .prepare(
            `UPDATE listings SET title=?,author=?,course=?,condition=?,price=?,description=?,college_id=?,category=?,department=?,updated_at=?
              WHERE id=? AND status='ON_SALE'`,
          )
          .run(input.title, input.author, input.course, input.condition, input.price, input.description,
            p.collegeId, input.category, p.department, now(), id);
        mustChange(r, "판매중인 교재만 수정할 수 있습니다.");
        if (row.price !== input.price) log(id, user.id, "UPDATE", `가격 ${row.price.toLocaleString("ko-KR")}원 → ${input.price.toLocaleString("ko-KR")}원`);
        // 가격을 내리면 찜한 사람에게 알린다
        if (input.price < row.price) {
          const fans = db.prepare("SELECT user_id FROM favorites WHERE listing_id = ?").all(id);
          for (const f of fans)
            notes.push(f.user_id, "PRICE_DROP", id, `찜한 「${input.title}」 가격이 ${input.price.toLocaleString("ko-KR")}원으로 내려갔습니다.`);
        }
        else log(id, user.id, "UPDATE", "판매 정보 수정");
        return shapeListing(q.listing.get(id), user);
      });
    },

    // 구매 요청이 한 번도 없는 판매중 교재만 삭제. 거래 기록이 있으면 판매 중지(WITHDRAWN)로 비활성화한다.
    deleteListing(id, user) {
      const row = loadListing(id, user);
      assertSeller(row, user, "삭제");
      if (row.status !== "ON_SALE") throw invalidState("판매중인 교재만 삭제할 수 있습니다.");
      const n = db.prepare("SELECT COUNT(*) AS n FROM purchase_requests WHERE listing_id = ?").get(id).n;
      if (n > 0)
        throw new ApiError(409, "HAS_REQUESTS", "구매 요청 기록이 있는 교재는 삭제할 수 없습니다. 판매 중지를 사용하세요.");
      if (db.prepare("SELECT COUNT(*) AS n FROM reports WHERE listing_id = ?").get(id).n > 0)
        throw new ApiError(409, "HAS_REPORTS", "신고 기록이 있는 교재는 삭제할 수 없습니다. 판매 중지를 사용하세요.");
      transaction(db, () => {
        db.prepare("DELETE FROM listing_events WHERE listing_id = ?").run(id);
        db.prepare("DELETE FROM listing_photos WHERE listing_id = ?").run(id);
        // 찜은 함께 지우고, 이미 보낸 알림은 남기되 글 연결만 끊는다 (외래 키 오류 방지)
        db.prepare("DELETE FROM favorites WHERE listing_id = ?").run(id);
        db.prepare("UPDATE notifications SET listing_id = NULL WHERE listing_id = ?").run(id);
        mustChange(db.prepare("DELETE FROM listings WHERE id = ? AND status = 'ON_SALE'").run(id), "삭제할 수 없는 상태입니다.");
      });
    },

    // ---------- 상태 전이 ----------
    // 판매 중지: ON_SALE → WITHDRAWN, 대기중 요청은 모두 거절
    withdraw(id, user) {
      const row = loadListing(id, user);
      assertSeller(row, user, "판매 중지");
      if (row.status !== "ON_SALE") throw invalidState("판매중인 교재만 판매 중지할 수 있습니다.");
      return transaction(db, () => {
        const t = now();
        mustChange(q.setListingStatus.run("WITHDRAWN", t, id, "ON_SALE"), "이미 상태가 바뀌었습니다.");
        const waiting = pendingBuyers.all(id, 0).map((r) => r.buyer_id);
        const rejected = Number(q.rejectAllPending.run(t, id).changes);
        for (const b of waiting) notes.push(b, "REJECTED", id, `판매자가 「${row.title}」 판매를 중지했습니다.`);
        log(id, user.id, "WITHDRAW", rejected ? `대기중 요청 ${rejected}건 자동 거절` : "");
        return shapeListing(q.listing.get(id), user);
      });
    },

    // 구매 요청: 로그인 사용자, 본인 교재 아님, 판매중, 숨김 아님, 진행 중인 내 요청이 없음
    createRequest(listingId, input, user) {
      const row = loadListing(listingId, user);
      if (row.seller_id === user.id) throw forbidden("본인이 등록한 교재에는 구매 요청을 할 수 없습니다.");
      if (row.hidden) throw invalidState("숨김 처리된 교재에는 요청할 수 없습니다.");
      if (row.status !== "ON_SALE")
        throw invalidState(row.status === "RESERVED" ? "이미 예약된 교재입니다." : "판매가 끝난 교재입니다.");
      const dup = db
        .prepare("SELECT id FROM purchase_requests WHERE listing_id=? AND buyer_id=? AND status IN ('PENDING','ACCEPTED')")
        .get(listingId, user.id);
      if (dup) throw new ApiError(409, "DUPLICATE_REQUEST", "이미 이 교재에 진행 중인 구매 요청이 있습니다.");
      return transaction(db, () => {
        const t = now();
        let r;
        try {
          r = db
            .prepare(
              "INSERT INTO purchase_requests(listing_id,buyer_id,message,status,created_at,updated_at) VALUES (?,?,?,'PENDING',?,?)",
            )
            .run(listingId, user.id, input.message, t, t);
        } catch (e) {
          if (String(e.message).includes("UNIQUE"))
            throw new ApiError(409, "DUPLICATE_REQUEST", "이미 이 교재에 진행 중인 구매 요청이 있습니다.");
          throw e;
        }
        log(listingId, user.id, "REQUEST", "구매 요청");
        notes.push(row.seller_id, "REQUEST", listingId, `${user.name}님이 「${row.title}」 구매를 요청했습니다.`);
        return shapeRequest(q.request.get(Number(r.lastInsertRowid)));
      });
    },

    // 수락: 판매자만, 교재 판매중 + 요청 대기중. 요청 수락·교재 예약·다른 요청 거절을 하나의 트랜잭션으로.
    acceptRequest(requestId, user) {
      const req = loadRequest(requestId);
      const row = loadListing(req.listing_id, user);
      assertSeller(row, user, "구매 요청을 수락");
      if (row.hidden) throw invalidState("숨김 처리된 교재는 거래를 진행할 수 없습니다.");
      if (req.status !== "PENDING") throw invalidState("대기중인 요청만 수락할 수 있습니다.");
      if (row.status !== "ON_SALE") throw invalidState("판매중인 교재만 예약할 수 있습니다.");
      return transaction(db, () => {
        const t = now();
        mustChange(q.setRequestStatus.run("ACCEPTED", t, requestId, "PENDING"), "대기중인 요청만 수락할 수 있습니다.");
        failpoint("accept.afterRequestUpdate");
        mustChange(q.setListingStatus.run("RESERVED", t, row.id, "ON_SALE"), "판매중인 교재만 예약할 수 있습니다.");
        const others = pendingBuyers.all(row.id, requestId).map((r) => r.buyer_id);
        const rejected = Number(q.rejectOtherPending.run(t, row.id, requestId).changes);
        log(row.id, user.id, "ACCEPT", `${req.buyer_name}님 요청 수락${rejected ? `, 다른 요청 ${rejected}건 자동 거절` : ""}`);
        notes.push(req.buyer_id, "ACCEPTED", row.id, `「${row.title}」 구매 요청이 수락되어 예약되었습니다. 직거래 약속을 잡으세요.`);
        for (const b of others) notes.push(b, "REJECTED", row.id, `「${row.title}」이(가) 다른 구매자와 예약되어 요청이 마감되었습니다.`);
        return { listing: shapeListing(q.listing.get(row.id), user), request: shapeRequest(q.request.get(requestId)) };
      });
    },

    // 거절: 판매자만, 대기중 요청만
    rejectRequest(requestId, user) {
      const req = loadRequest(requestId);
      const row = loadListing(req.listing_id, user);
      assertSeller(row, user, "구매 요청을 거절");
      if (req.status !== "PENDING") throw invalidState("대기중인 요청만 거절할 수 있습니다.");
      return transaction(db, () => {
        mustChange(q.setRequestStatus.run("REJECTED", now(), requestId, "PENDING"), "대기중인 요청만 거절할 수 있습니다.");
        log(row.id, user.id, "REJECT", `${req.buyer_name}님 요청 거절`);
        notes.push(req.buyer_id, "REJECTED", row.id, `「${row.title}」 구매 요청이 거절되었습니다.`);
        return shapeRequest(q.request.get(requestId));
      });
    },

    // 취소: 요청한 구매자 본인만. 대기중이면 요청만 취소, 예약(수락)된 상태면 교재도 판매중으로 되돌린다.
    cancelRequest(requestId, user) {
      const req = loadRequest(requestId);
      if (req.buyer_id !== user.id) throw forbidden("본인의 구매 요청만 취소할 수 있습니다.");
      if (!["PENDING", "ACCEPTED"].includes(req.status)) throw invalidState("이미 끝난 요청은 취소할 수 없습니다.");
      const listing = q.listing.get(req.listing_id);
      return transaction(db, () => {
        const t = now();
        mustChange(q.setRequestStatus.run("CANCELED", t, requestId, req.status), "이미 상태가 바뀐 요청입니다.");
        if (req.status === "ACCEPTED") {
          mustChange(q.setListingStatus.run("ON_SALE", t, req.listing_id, "RESERVED"), "교재 상태가 올바르지 않습니다.");
          log(req.listing_id, user.id, "CANCEL", "구매자가 예약을 취소하여 다시 판매중");
          notes.push(listing.seller_id, "CANCELED", req.listing_id, `${user.name}님이 「${listing.title}」 예약을 취소했습니다. 다시 판매중입니다.`);
        } else {
          log(req.listing_id, user.id, "CANCEL", "구매자가 요청을 취소");
          notes.push(listing.seller_id, "CANCELED", req.listing_id, `${user.name}님이 「${listing.title}」 구매 요청을 취소했습니다.`);
        }
        return shapeRequest(q.request.get(requestId));
      });
    },

    // 예약 해제: 판매자만, 예약중일 때. 수락했던 요청은 거절로, 교재는 판매중으로.
    release(id, user) {
      const row = loadListing(id, user);
      assertSeller(row, user, "예약을 해제");
      if (row.status !== "RESERVED") throw invalidState("예약중인 교재만 예약 해제할 수 있습니다.");
      return transaction(db, () => {
        const t = now();
        const acc = q.acceptedFor.get(id);
        if (acc) mustChange(q.setRequestStatus.run("REJECTED", t, acc.id, "ACCEPTED"), "예약 요청 상태가 올바르지 않습니다.");
        mustChange(q.setListingStatus.run("ON_SALE", t, id, "RESERVED"), "예약중인 교재만 예약 해제할 수 있습니다.");
        log(id, user.id, "RELEASE", "판매자가 예약을 해제하여 다시 판매중");
        if (acc) notes.push(acc.buyer_id, "RELEASED", id, `판매자가 「${row.title}」 예약을 해제했습니다.`);
        return shapeListing(q.listing.get(id), user);
      });
    },

    // 거래 완료: 판매자만, 예약중일 때. 교재 SOLD + 수락된 요청 COMPLETED. 이후 변경 불가(종료 상태).
    complete(id, user) {
      const row = loadListing(id, user);
      assertSeller(row, user, "거래 완료 처리");
      if (row.status !== "RESERVED") throw invalidState("예약중인 교재만 거래 완료할 수 있습니다.");
      return transaction(db, () => {
        const t = now();
        const acc = q.acceptedFor.get(id);
        if (!acc) throw invalidState("수락된 구매 요청이 없습니다.");
        mustChange(q.setRequestStatus.run("COMPLETED", t, acc.id, "ACCEPTED"), "예약 요청 상태가 올바르지 않습니다.");
        failpoint("complete.afterRequestUpdate");
        mustChange(q.setListingStatus.run("SOLD", t, id, "RESERVED"), "예약중인 교재만 거래 완료할 수 있습니다.");
        log(id, user.id, "COMPLETE", "거래 완료");
        notes.push(acc.buyer_id, "COMPLETED", id, `「${row.title}」 거래가 완료되었습니다. 판매자 후기를 남겨 주세요.`);
        return shapeListing(q.listing.get(id), user);
      });
    },

    // ---------- 관리자 ----------
    setHidden(id, { hidden, reason }, admin) {
      const row = q.listing.get(id);
      if (!row) throw notFound();
      if (Boolean(row.hidden) === hidden) throw invalidState(hidden ? "이미 숨김 상태입니다." : "숨김 상태가 아닙니다.");
      return transaction(db, () => {
        db.prepare("UPDATE listings SET hidden=?, hidden_reason=?, updated_at=? WHERE id=?").run(
          hidden ? 1 : 0,
          hidden ? reason || "관리자 숨김" : null,
          now(),
          id,
        );
        log(id, admin.id, hidden ? "HIDE" : "UNHIDE", hidden ? reason || "" : "");
        return shapeListing(q.listing.get(id), admin);
      });
    },
  };
}

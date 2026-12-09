// 관리자 기능: 회원 목록, 계정 정지/해제, 운영 통계
import { ApiError } from "./errors.js";
import { transaction, now, likePattern } from "./db.js";
import { createNotifications } from "./notifications.js";

export function createAdmin(db) {
  const notes = createNotifications(db);
  return {
    users({ q = "" } = {}) {
      const like = likePattern(q);
      return db
        .prepare(
          `SELECT u.id, u.email, u.name, u.role, u.suspended, u.created_at,
                  (SELECT COUNT(*) FROM listings l WHERE l.seller_id = u.id) AS listing_count,
                  (SELECT COUNT(*) FROM listings l WHERE l.seller_id = u.id AND l.status = 'SOLD') AS sold_count,
                  (SELECT COUNT(*) FROM purchase_requests r WHERE r.buyer_id = u.id) AS request_count,
                  (SELECT COUNT(*) FROM reports p JOIN listings l ON l.id = p.listing_id
                    WHERE l.seller_id = u.id AND p.status = 'RESOLVED') AS resolved_reports
             FROM users u WHERE u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' ORDER BY u.id LIMIT 200`,
        )
        .all(like, like)
        .map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name,
          role: u.role,
          suspended: Boolean(u.suspended),
          createdAt: u.created_at,
          listingCount: u.listing_count,
          soldCount: u.sold_count,
          requestCount: u.request_count,
          resolvedReports: u.resolved_reports,
        }));
    },

    // 정지: 관리자 계정·자기 자신은 정지할 수 없다. 정지하면 그 사람의 대기중 요청은 취소, 판매중 글은 숨김.
    setSuspended(userId, suspended, admin) {
      const u = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
      if (!u) throw new ApiError(404, "NOT_FOUND", "사용자를 찾을 수 없습니다.");
      if (u.id === admin.id) throw new ApiError(409, "INVALID_STATE", "자기 자신은 정지할 수 없습니다.");
      if (u.role === "ADMIN") throw new ApiError(409, "INVALID_STATE", "관리자 계정은 정지할 수 없습니다.");
      if (Boolean(u.suspended) === suspended)
        throw new ApiError(409, "INVALID_STATE", suspended ? "이미 정지된 계정입니다." : "정지된 계정이 아닙니다.");
      return transaction(db, () => {
        const t = now();
        db.prepare("UPDATE users SET suspended = ? WHERE id = ?").run(suspended ? 1 : 0, userId);
        let canceled = 0;
        let hidden = 0;
        if (suspended) {
          canceled = Number(
            db.prepare("UPDATE purchase_requests SET status='CANCELED', updated_at=? WHERE buyer_id=? AND status='PENDING'").run(t, userId)
              .changes,
          );
          const onSale = db.prepare("SELECT id, title FROM listings WHERE seller_id=? AND status='ON_SALE' AND hidden=0").all(userId);
          for (const l of onSale) {
            db.prepare("UPDATE listings SET hidden=1, hidden_reason='판매자 계정 정지', updated_at=? WHERE id=?").run(t, l.id);
            db.prepare("INSERT INTO listing_events(listing_id, actor_id, action, detail, created_at) VALUES (?,?,?,?,?)").run(
              l.id, admin.id, "HIDE", "판매자 계정 정지", t,
            );
          }
          hidden = onSale.length;
        } else {
          notes.push(userId, "UNSUSPENDED", null, "계정 정지가 해제되었습니다.");
        }
        return { userId, suspended, canceledRequests: canceled, hiddenListings: hidden };
      });
    },

    stats() {
      const one = (sql, ...a) => db.prepare(sql).get(...a).n;
      const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
      const byStatus = Object.fromEntries(
        db.prepare("SELECT status, COUNT(*) AS n FROM listings GROUP BY status").all().map((r) => [r.status, r.n]),
      );
      return {
        users: one("SELECT COUNT(*) AS n FROM users"),
        suspendedUsers: one("SELECT COUNT(*) AS n FROM users WHERE suspended = 1"),
        listings: byStatus,
        hiddenListings: one("SELECT COUNT(*) AS n FROM listings WHERE hidden = 1"),
        openReports: one("SELECT COUNT(*) AS n FROM reports WHERE status = 'OPEN'"),
        completedLast7Days: one("SELECT COUNT(*) AS n FROM purchase_requests WHERE status='COMPLETED' AND updated_at > ?", weekAgo),
        averageRating: db.prepare("SELECT ROUND(AVG(rating), 2) AS n FROM reviews").get().n,
        topColleges: db
          .prepare(
            `SELECT c.name, COUNT(l.id) AS n FROM colleges c JOIN listings l ON l.college_id = c.id
              GROUP BY c.id ORDER BY n DESC LIMIT 5`,
          )
          .all()
          .map((r) => ({ name: r.name, count: r.n })),
      };
    },
  };
}

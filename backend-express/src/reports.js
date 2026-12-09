// 판매글 신고와 관리자 처리.
// 신고: 로그인 사용자, 본인 글 아님, 같은 글에 처리 대기 중인 내 신고 없음
// 처리(RESOLVED): 관리자만, OPEN 일 때만. 글을 숨기고 같은 글의 다른 OPEN 신고도 함께 처리 (한 트랜잭션)
// 기각(DISMISSED): 관리자만, OPEN 일 때만. RESOLVED / DISMISSED 는 종료 상태
import { ApiError } from "./errors.js";
import { transaction, now } from "./db.js";
import { failpoint } from "./failpoints.js";
import { createNotifications } from "./notifications.js";

export const REPORT_REASONS = ["FAKE", "INAPPROPRIATE", "SPAM", "OTHER"];
export const REPORT_STATUS = ["OPEN", "RESOLVED", "DISMISSED"];

export function createReports(db) {
  const notes = createNotifications(db);
  const byId = db.prepare(
    `SELECT r.*, u.name AS reporter_name, l.title AS listing_title, l.hidden AS listing_hidden, l.seller_id
       FROM reports r JOIN users u ON u.id = r.reporter_id JOIN listings l ON l.id = r.listing_id WHERE r.id = ?`,
  );
  const shape = (r) => ({
    id: r.id,
    listingId: r.listing_id,
    listingTitle: r.listing_title,
    listingHidden: Boolean(r.listing_hidden),
    reporterId: r.reporter_id,
    reporterName: r.reporter_name,
    reason: r.reason,
    detail: r.detail,
    status: r.status,
    resolutionNote: r.resolution_note,
    createdAt: r.created_at,
    handledAt: r.handled_at,
  });
  const event = db.prepare(
    "INSERT INTO listing_events(listing_id, actor_id, action, detail, created_at) VALUES (?,?,?,?,?)",
  );

  return {
    create(listingId, { reason, detail }, user) {
      const l = db.prepare("SELECT id, seller_id, hidden FROM listings WHERE id = ?").get(listingId);
      if (!l || l.hidden) throw new ApiError(404, "NOT_FOUND", "교재를 찾을 수 없습니다.");
      if (l.seller_id === user.id) throw new ApiError(403, "FORBIDDEN", "본인 글은 신고할 수 없습니다.");
      const dup = db
        .prepare("SELECT id FROM reports WHERE listing_id = ? AND reporter_id = ? AND status = 'OPEN'")
        .get(listingId, user.id);
      if (dup) throw new ApiError(409, "DUPLICATE_REPORT", "이미 신고한 글입니다. 관리자 확인을 기다려 주세요.");
      try {
        const r = db
          .prepare("INSERT INTO reports(listing_id, reporter_id, reason, detail, created_at) VALUES (?,?,?,?,?)")
          .run(listingId, user.id, reason, detail, now());
        return shape(byId.get(Number(r.lastInsertRowid)));
      } catch (e) {
        if (String(e.message).includes("UNIQUE"))
          throw new ApiError(409, "DUPLICATE_REPORT", "이미 신고한 글입니다. 관리자 확인을 기다려 주세요.");
        throw e;
      }
    },

    list({ status = "" } = {}) {
      const rows = db
        .prepare(
          `SELECT r.*, u.name AS reporter_name, l.title AS listing_title, l.hidden AS listing_hidden, l.seller_id
             FROM reports r JOIN users u ON u.id = r.reporter_id JOIN listings l ON l.id = r.listing_id
            ${status ? "WHERE r.status = ?" : ""}
            ORDER BY CASE r.status WHEN 'OPEN' THEN 0 ELSE 1 END, r.id DESC LIMIT 200`,
        )
        .all(...(status ? [status] : []));
      return rows.map(shape);
    },

    // 처리: 신고 RESOLVED + 글 숨김 + 같은 글의 다른 OPEN 신고도 RESOLVED + 이력 (하나의 트랜잭션)
    resolve(id, { note }, admin) {
      const r = byId.get(id);
      if (!r) throw new ApiError(404, "NOT_FOUND", "신고를 찾을 수 없습니다.");
      if (r.status !== "OPEN") throw new ApiError(409, "INVALID_STATE", "이미 처리된 신고입니다.");
      return transaction(db, () => {
        const t = now();
        const changed = db
          .prepare(
            "UPDATE reports SET status='RESOLVED', handled_by=?, handled_at=?, resolution_note=? WHERE listing_id=? AND status='OPEN'",
          )
          .run(admin.id, t, note, r.listing_id);
        if (Number(changed.changes) < 1) throw new ApiError(409, "INVALID_STATE", "이미 처리된 신고입니다.");
        failpoint("report.resolve.afterReportUpdate");
        if (!r.listing_hidden) {
          db.prepare("UPDATE listings SET hidden=1, hidden_reason=?, updated_at=? WHERE id=?").run(
            `신고 처리: ${note || r.reason}`,
            t,
            r.listing_id,
          );
          event.run(r.listing_id, admin.id, "HIDE", `신고 처리로 숨김${note ? ` (${note})` : ""}`, t);
          notes.push(r.seller_id, "HIDDEN", r.listing_id, `「${r.listing_title}」이(가) 신고 처리로 숨김 처리되었습니다.`);
        }
        return shape(byId.get(id));
      });
    },

    dismiss(id, { note }, admin) {
      const r = byId.get(id);
      if (!r) throw new ApiError(404, "NOT_FOUND", "신고를 찾을 수 없습니다.");
      if (r.status !== "OPEN") throw new ApiError(409, "INVALID_STATE", "이미 처리된 신고입니다.");
      const changed = db
        .prepare("UPDATE reports SET status='DISMISSED', handled_by=?, handled_at=?, resolution_note=? WHERE id=? AND status='OPEN'")
        .run(admin.id, now(), note, id);
      if (Number(changed.changes) !== 1) throw new ApiError(409, "INVALID_STATE", "이미 처리된 신고입니다.");
      return shape(byId.get(id));
    },
  };
}

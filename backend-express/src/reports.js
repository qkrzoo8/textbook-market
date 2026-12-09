// 판매글 신고와 관리자 처리.
// 신고: 로그인 사용자, 본인 글 아님, 같은 글에 처리 대기 중인 내 신고 없음
// 처리(RESOLVED): 관리자만, OPEN 일 때만. 글을 숨기고 같은 글의 다른 OPEN 신고도 함께 처리 (한 트랜잭션)
// 기각(DISMISSED): 관리자만, OPEN 일 때만. RESOLVED / DISMISSED 는 종료 상태
import { ApiError } from "./errors.js";
import { transaction, now } from "./db.js";

export const REPORT_REASONS = ["FAKE", "INAPPROPRIATE", "SPAM", "OTHER"];
export const REPORT_STATUS = ["OPEN", "RESOLVED", "DISMISSED"];

export function createReports(db) {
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
      if (!l || l.hidden) throw new ApiError(404, "NOT_FOUND", "교재을(를) 찾을 수 없습니다.");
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
  };
}

// 알림 저장소. push(...) 는 상태 변경 트랜잭션 안에서 호출되어, 상태가 바뀔 때만 알림이 남는다.
import { ApiError } from "./errors.js";
import { now } from "./db.js";

export function createNotifications(db) {
  const insert = db.prepare(
    "INSERT INTO notifications(user_id, type, listing_id, message, created_at) VALUES (?,?,?,?,?)",
  );
  const shape = (n) => ({
    id: n.id,
    type: n.type,
    listingId: n.listing_id,
    message: n.message,
    read: Boolean(n.read_at),
    createdAt: n.created_at,
  });
  return {
    push(userId, type, listingId, message) {
      insert.run(userId, type, listingId, message, now());
    },
    list(user, { unreadOnly = false } = {}) {
      return db
        .prepare(
          `SELECT * FROM notifications WHERE user_id = ? ${unreadOnly ? "AND read_at IS NULL" : ""} ORDER BY id DESC LIMIT 50`,
        )
        .all(user.id)
        .map(shape);
    },
    unreadCount(user) {
      return db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL").get(user.id).n;
    },
    // 본인 알림만 읽음 처리할 수 있다. 이미 읽은 알림은 그대로 둔다(멱등).
    markRead(id, user) {
      const n = db.prepare("SELECT * FROM notifications WHERE id = ?").get(id);
      if (!n || n.user_id !== user.id) throw new ApiError(404, "NOT_FOUND", "알림을 찾을 수 없습니다.");
      if (!n.read_at) db.prepare("UPDATE notifications SET read_at = ? WHERE id = ?").run(now(), id);
      return shape(db.prepare("SELECT * FROM notifications WHERE id = ?").get(id));
    },
    markAllRead(user) {
      const r = db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(now(), user.id);
      return { updated: Number(r.changes) };
    },
  };
}

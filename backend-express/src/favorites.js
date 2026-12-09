// 찜하기. PUT/DELETE 를 멱등으로 만들어 여러 번 눌러도 결과가 같다.
import { ApiError } from "./errors.js";
import { now } from "./db.js";

export function createFavorites(db) {
  const listingVisible = (id, user) => {
    const l = db.prepare("SELECT id, seller_id, hidden FROM listings WHERE id = ?").get(id);
    if (!l || (l.hidden && l.seller_id !== user.id && user.role !== "ADMIN"))
      throw new ApiError(404, "NOT_FOUND", "교재를 찾을 수 없습니다.");
    return l;
  };
  const count = (id) => db.prepare("SELECT COUNT(*) AS n FROM favorites WHERE listing_id = ?").get(id).n;
  return {
    add(listingId, user) {
      const l = listingVisible(listingId, user);
      if (l.seller_id === user.id) throw new ApiError(403, "FORBIDDEN", "본인 교재는 찜할 수 없습니다.");
      db.prepare("INSERT OR IGNORE INTO favorites(user_id, listing_id, created_at) VALUES (?,?,?)").run(user.id, listingId, now());
      return { listingId, favorited: true, count: count(listingId) };
    },
    remove(listingId, user) {
      listingVisible(listingId, user);
      db.prepare("DELETE FROM favorites WHERE user_id = ? AND listing_id = ?").run(user.id, listingId);
      return { listingId, favorited: false, count: count(listingId) };
    },
    has: (listingId, userId) => Boolean(db.prepare("SELECT 1 FROM favorites WHERE user_id=? AND listing_id=?").get(userId, listingId)),
    count,
    listingIds: (userId) =>
      db.prepare("SELECT listing_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC").all(userId).map((r) => r.listing_id),
  };
}

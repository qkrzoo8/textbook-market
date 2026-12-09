// 거래 후기. 거래 완료(COMPLETED)된 요청의 구매자 본인만, 요청 하나당 한 번 남길 수 있다.
import { ApiError } from "./errors.js";
import { now } from "./db.js";

export function createReviews(db) {
  const shape = (r) => ({
    id: r.id,
    listingId: r.listing_id,
    listingTitle: r.listing_title,
    sellerId: r.seller_id,
    buyerId: r.buyer_id,
    buyerName: r.buyer_name,
    rating: r.rating,
    comment: r.comment,
    createdAt: r.created_at,
  });
  const byId = db.prepare(
    `SELECT v.*, b.name AS buyer_name, l.title AS listing_title
       FROM reviews v JOIN users b ON b.id = v.buyer_id JOIN listings l ON l.id = v.listing_id WHERE v.id = ?`,
  );

  return {
    create(requestId, { rating, comment }, user) {
      const req = db
        .prepare(
          `SELECT r.*, l.seller_id FROM purchase_requests r JOIN listings l ON l.id = r.listing_id WHERE r.id = ?`,
        )
        .get(requestId);
      if (!req) throw new ApiError(404, "NOT_FOUND", "구매 요청을 찾을 수 없습니다.");
      if (req.buyer_id !== user.id) throw new ApiError(403, "FORBIDDEN", "거래한 구매자 본인만 후기를 남길 수 있습니다.");
      if (req.status !== "COMPLETED") throw new ApiError(409, "INVALID_STATE", "거래가 완료된 뒤에 후기를 남길 수 있습니다.");
      if (db.prepare("SELECT id FROM reviews WHERE request_id = ?").get(requestId))
        throw new ApiError(409, "DUPLICATE_REVIEW", "이미 후기를 남긴 거래입니다.");
      try {
        const r = db
          .prepare(
            "INSERT INTO reviews(request_id, listing_id, seller_id, buyer_id, rating, comment, created_at) VALUES (?,?,?,?,?,?,?)",
          )
          .run(requestId, req.listing_id, req.seller_id, user.id, rating, comment, now());
        return shape(byId.get(Number(r.lastInsertRowid)));
      } catch (e) {
        if (String(e.message).includes("UNIQUE")) throw new ApiError(409, "DUPLICATE_REVIEW", "이미 후기를 남긴 거래입니다.");
        throw e;
      }
    },

    // 판매자가 받은 후기 (공개)
    forSeller(sellerId) {
      const seller = db.prepare("SELECT id, name FROM users WHERE id = ?").get(sellerId);
      if (!seller) throw new ApiError(404, "NOT_FOUND", "사용자를 찾을 수 없습니다.");
      const items = db
        .prepare(
          `SELECT v.*, b.name AS buyer_name, l.title AS listing_title
             FROM reviews v JOIN users b ON b.id = v.buyer_id JOIN listings l ON l.id = v.listing_id
            WHERE v.seller_id = ? ORDER BY v.id DESC LIMIT 100`,
        )
        .all(sellerId)
        .map(shape);
      const avg = items.length ? Math.round((items.reduce((a, r) => a + r.rating, 0) / items.length) * 10) / 10 : null;
      return { seller: { id: seller.id, name: seller.name }, rating: avg, count: items.length, items };
    },
  };
}

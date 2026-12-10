// 교재 사진. 판매자 본인만, 판매중(ON_SALE)일 때만 올리고 지울 수 있다(수정 규칙과 같음).
// 형식은 Content-Type 이 아니라 파일 앞부분(매직 넘버)으로 판단한다.
import { ApiError } from "./errors.js";
import { transaction, now } from "./db.js";

export const MAX_PHOTOS = 5;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export function sniffImage(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "image/png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  return null;
}

export function createPhotos(db) {
  const listing = db.prepare("SELECT id, seller_id, status, hidden FROM listings WHERE id = ?");
  const count = db.prepare("SELECT COUNT(*) AS n FROM listing_photos WHERE listing_id = ?");
  const insert = db.prepare("INSERT INTO listing_photos(listing_id, mime, size, data, created_at) VALUES (?,?,?,?,?)");
  const meta = db.prepare("SELECT id FROM listing_photos WHERE listing_id = ? ORDER BY id");
  const one = db.prepare(
    "SELECT p.id, p.listing_id, p.mime, p.data, l.hidden FROM listing_photos p JOIN listings l ON l.id = p.listing_id WHERE p.id = ?",
  );

  function ownListing(id, user) {
    const l = listing.get(id);
    if (!l || (l.hidden && l.seller_id !== user.id && user.role !== "ADMIN"))
      throw new ApiError(404, "NOT_FOUND", "교재를 찾을 수 없습니다.");
    if (l.seller_id !== user.id) throw new ApiError(403, "FORBIDDEN", "판매자 본인만 사진을 바꿀 수 있습니다.");
    if (l.status !== "ON_SALE") throw new ApiError(409, "INVALID_STATE", "판매중인 교재만 사진을 바꿀 수 있습니다.");
    return l;
  }

  return {
    // 표지 내려받기 전에 권한·상태를 먼저 확인한다 (권한 없는 사람이 서버에 외부 요청을 시키지 못하게)
    assertCanEdit: (listingId, user) => void ownListing(listingId, user),

    ids: (listingId) => meta.all(listingId).map((p) => p.id),

    add(listingId, buf, user) {
      ownListing(listingId, user);
      if (!Buffer.isBuffer(buf) || buf.length === 0) throw new ApiError(400, "BAD_INPUT", "사진 파일을 보내주세요.");
      const mime = sniffImage(buf);
      if (!mime) throw new ApiError(415, "UNSUPPORTED_IMAGE", "JPG·PNG·WebP 사진만 올릴 수 있습니다.");
      return transaction(db, () => {
        if (count.get(listingId).n >= MAX_PHOTOS)
          throw new ApiError(409, "TOO_MANY_PHOTOS", `사진은 교재당 ${MAX_PHOTOS}장까지입니다.`);
        const id = Number(insert.run(listingId, mime, buf.length, buf, now()).lastInsertRowid);
        return { id, url: `/api/photos/${id}` };
      });
    },

    remove(listingId, photoId, user) {
      ownListing(listingId, user);
      const r = db.prepare("DELETE FROM listing_photos WHERE id = ? AND listing_id = ?").run(photoId, listingId);
      if (r.changes !== 1) throw new ApiError(404, "NOT_FOUND", "사진을 찾을 수 없습니다.");
    },

    // <img> 는 토큰을 보내지 않으므로, 숨김 처리된 글의 사진은 누구에게나 404
    get(photoId) {
      const p = one.get(photoId);
      if (!p || p.hidden) throw new ApiError(404, "NOT_FOUND", "사진을 찾을 수 없습니다.");
      return p;
    },
  };
}

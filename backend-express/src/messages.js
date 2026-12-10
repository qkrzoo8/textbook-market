// 쪽지: 구매 요청 하나에 묶인 판매자·구매자 사이의 메시지.
// 읽기는 두 당사자와 관리자, 보내기는 두 당사자만. 진행 중(PENDING·ACCEPTED)인 요청에서만 보낼 수 있다.
import { ApiError } from "./errors.js";
import { transaction, now } from "./db.js";
import { createNotifications } from "./notifications.js";
import { failpoint } from "./failpoints.js";

const OPEN = new Set(["PENDING", "ACCEPTED"]);

export function createMessages(db) {
  const notes = createNotifications(db);
  const loadRequest = db.prepare(
    `SELECT r.id, r.status, r.buyer_id, l.id AS listing_id, l.seller_id, l.title, l.hidden
       FROM purchase_requests r JOIN listings l ON l.id = r.listing_id WHERE r.id = ?`,
  );
  const listStmt = db.prepare(
    `SELECT m.*, u.name AS sender_name FROM request_messages m JOIN users u ON u.id = m.sender_id
      WHERE m.request_id = ? ORDER BY m.id`,
  );
  const insert = db.prepare("INSERT INTO request_messages(request_id, sender_id, body, created_at) VALUES (?,?,?,?)");
  const byId = db.prepare(
    "SELECT m.*, u.name AS sender_name FROM request_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?",
  );

  const shape = (m, viewer) => ({
    id: m.id,
    requestId: m.request_id,
    senderId: m.sender_id,
    senderName: m.sender_name,
    mine: m.sender_id === viewer.id,
    body: m.body,
    createdAt: m.created_at,
  });

  function load(requestId, user) {
    const r = loadRequest.get(requestId);
    if (!r) throw new ApiError(404, "NOT_FOUND", "구매 요청을 찾을 수 없습니다.");
    const party = user.id === r.buyer_id || user.id === r.seller_id;
    return { r, party };
  }

  return {
    list(requestId, user) {
      const { r, party } = load(requestId, user);
      if (!party && user.role !== "ADMIN") throw new ApiError(403, "FORBIDDEN", "거래 당사자만 쪽지를 볼 수 있습니다.");
      return { requestStatus: r.status, canSend: party && OPEN.has(r.status) && !r.hidden, items: listStmt.all(requestId).map((m) => shape(m, user)) };
    },

    send(requestId, body, user) {
      const { r, party } = load(requestId, user);
      if (!party) throw new ApiError(403, "FORBIDDEN", "거래 당사자만 쪽지를 보낼 수 있습니다.");
      if (r.hidden) throw new ApiError(409, "INVALID_STATE", "숨김 처리된 교재의 요청에는 쪽지를 보낼 수 없습니다.");
      if (!OPEN.has(r.status)) throw new ApiError(409, "INVALID_STATE", "끝난 요청에는 쪽지를 보낼 수 없습니다.");
      return transaction(db, () => {
        const id = Number(insert.run(requestId, user.id, body, now()).lastInsertRowid);
        failpoint("message.afterInsert");
        const to = user.id === r.buyer_id ? r.seller_id : r.buyer_id;
        const preview = body.length > 30 ? `${body.slice(0, 30)}…` : body;
        notes.push(to, "MESSAGE", r.listing_id, `${user.name}님의 쪽지 (「${r.title}」): ${preview}`);
        return shape(byId.get(id), user);
      });
    },
  };
}

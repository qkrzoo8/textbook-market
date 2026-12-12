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

  const markRead = db.prepare(
    `INSERT INTO request_message_reads(request_id, user_id, last_read_id) VALUES (?,?,?)
       ON CONFLICT(request_id, user_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`,
  );
  // 쪽지함: 내가 구매자나 판매자인 요청 중 쪽지가 있거나 아직 진행 중인 것. 최근 활동 순.
  const inboxStmt = db.prepare(
    `SELECT r.id, r.status, r.buyer_id, r.created_at, l.id AS listing_id, l.title, l.seller_id, l.hidden,
            (SELECT MIN(p.id) FROM listing_photos p WHERE p.listing_id = l.id) AS thumb_id,
            CASE WHEN r.buyer_id = :me THEN s.name ELSE b.name END AS other_name,
            lm.body AS last_body, lm.sender_id AS last_sender, lm.created_at AS last_at,
            (SELECT COUNT(*) FROM request_messages m
              WHERE m.request_id = r.id AND m.sender_id <> :me
                AND m.id > COALESCE((SELECT last_read_id FROM request_message_reads WHERE request_id = r.id AND user_id = :me), 0)) AS unread
       FROM purchase_requests r
       JOIN listings l ON l.id = r.listing_id
       JOIN users b ON b.id = r.buyer_id
       JOIN users s ON s.id = l.seller_id
       LEFT JOIN request_messages lm ON lm.id = (SELECT MAX(id) FROM request_messages WHERE request_id = r.id)
      WHERE (r.buyer_id = :me OR l.seller_id = :me)
        AND (lm.id IS NOT NULL OR r.status IN ('PENDING','ACCEPTED'))
      ORDER BY COALESCE(lm.created_at, r.created_at) DESC, r.id DESC`,
  );
  const unreadStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM request_messages m
       JOIN purchase_requests r ON r.id = m.request_id JOIN listings l ON l.id = r.listing_id
      WHERE (r.buyer_id = :me OR l.seller_id = :me) AND m.sender_id <> :me
        AND m.id > COALESCE((SELECT last_read_id FROM request_message_reads WHERE request_id = r.id AND user_id = :me), 0)`,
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
      const items = listStmt.all(requestId);
      // 당사자가 대화를 열면 여기까지 읽은 것으로 기록한다 (관리자 열람은 기록하지 않음)
      if (party && items.length) markRead.run(requestId, user.id, items.at(-1).id);
      return { requestStatus: r.status, canSend: party && OPEN.has(r.status) && !r.hidden, items: items.map((m) => shape(m, user)) };
    },

    inbox(user) {
      return inboxStmt.all({ me: user.id }).map((r) => ({
        requestId: r.id,
        requestStatus: r.status,
        role: r.buyer_id === user.id ? "BUYER" : "SELLER",
        otherName: r.other_name,
        listing: { id: r.listing_id, title: r.title, thumbnailUrl: r.thumb_id ? `/api/photos/${r.thumb_id}` : null },
        canSend: OPEN.has(r.status) && !r.hidden,
        lastMessage: r.last_body === null ? null : { body: r.last_body, mine: r.last_sender === user.id, createdAt: r.last_at },
        unread: r.unread,
      }));
    },

    unreadCount(user) {
      return unreadStmt.get({ me: user.id }).n;
    },

    send(requestId, body, user) {
      const { r, party } = load(requestId, user);
      if (!party) throw new ApiError(403, "FORBIDDEN", "거래 당사자만 쪽지를 보낼 수 있습니다.");
      if (r.hidden) throw new ApiError(409, "INVALID_STATE", "숨김 처리된 교재의 요청에는 쪽지를 보낼 수 없습니다.");
      if (!OPEN.has(r.status)) throw new ApiError(409, "INVALID_STATE", "끝난 요청에는 쪽지를 보낼 수 없습니다.");
      return transaction(db, () => {
        const id = Number(insert.run(requestId, user.id, body, now()).lastInsertRowid);
        markRead.run(requestId, user.id, id);
        failpoint("message.afterInsert");
        const to = user.id === r.buyer_id ? r.seller_id : r.buyer_id;
        const preview = body.length > 30 ? `${body.slice(0, 30)}…` : body;
        notes.push(to, "MESSAGE", r.listing_id, `${user.name}님의 쪽지 (「${r.title}」): ${preview}`);
        return shape(byId.get(id), user);
      });
    },
  };
}

// API 호출 공통 모듈. 과제 2의 request()/Bearer 헤더/401 처리 구조를 그대로 쓰고,
// 토큰을 sessionStorage 에 두어 새로고침해도 로그인이 유지되게 바꿨다(탭을 닫으면 해제).
const KEY = "textbook-market-session";
let session = JSON.parse(sessionStorage.getItem(KEY) || "null") || { accessToken: "", user: null };
const listeners = new Set();

export const getSession = () => session;
export const onSessionChange = (fn) => listeners.add(fn);
function setSession(next) {
  session = next;
  if (next.accessToken) sessionStorage.setItem(KEY, JSON.stringify(next));
  else sessionStorage.removeItem(KEY);
  listeners.forEach((fn) => fn(session));
}
export const clearSession = () => setSession({ accessToken: "", user: null });

// 폼 제출 한 번마다 하나의 키. 같은 키로 재전송되면 서버가 처음 결과만 돌려준다.
export const newIdempotencyKey = () =>
  crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export async function request(path, { method = "GET", body, headers = {} } = {}) {
  let response;
  // 사진(Blob)은 JSON 으로 감싸지 않고 파일 그대로 보낸다
  const isFile = typeof Blob !== "undefined" && body instanceof Blob;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body !== undefined && { "Content-Type": isFile ? body.type || "application/octet-stream" : "application/json" }),
        ...(session.accessToken && { Authorization: `Bearer ${session.accessToken}` }),
        ...headers,
      },
      body: body === undefined || isFile ? body : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error("서버에 연결할 수 없습니다. 네트워크를 확인하세요."), { status: 0 });
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    // 토큰 만료·무효, 또는 계정 정지면 이 탭의 로그인 상태를 해제한다
    if ((response.status === 401 || data?.code === "ACCOUNT_SUSPENDED") && session.accessToken) clearSession();
    const error = new Error(data?.message || `요청이 실패했습니다 (HTTP ${response.status})`);
    error.status = response.status;
    error.code = data?.code;
    throw error;
  }
  // 목록 API는 전체 개수를 헤더로 준다 → 배열에 total 속성으로 붙여 둔다
  const total = response.headers.get("X-Total-Count");
  if (Array.isArray(data) && total !== null) data.total = Number(total);
  return data;
}

async function authenticate(path, body) {
  const data = await request(path, { method: "POST", body });
  setSession({ accessToken: data.accessToken, user: data.user });
  return data.user;
}
export async function rename(name) {
  const user = await request("/me", { method: "PATCH", body: { name } });
  setSession({ ...session, user });
  return user;
}
export const changePassword = (currentPassword, newPassword) =>
  request("/me/password", { method: "POST", body: { currentPassword, newPassword } });
export const login = (email, password) => authenticate("/auth/login", { email, password });
export const signup = (email, name, password) => authenticate("/auth/signup", { email, name, password });

const qs = (o) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v));
  return p.toString() ? `?${p}` : "";
};

export const api = {
  categories: () => request("/categories"),
  colleges: () => request("/colleges"),
  departments: (college) => request(`/colleges/${college}/departments`),
  courses: (filter = {}) => request(`/courses${qs(filter)}`),
  listings: (filter = {}) => request(`/listings${qs(filter)}`),
  listing: (id) => request(`/listings/${id}`),
  events: (id) => request(`/listings/${id}/events`),
  requests: (id) => request(`/listings/${id}/requests`),
  createListing: (input, key) => request("/listings", { method: "POST", body: input, headers: { "Idempotency-Key": key } }),
  updateListing: (id, input) => request(`/listings/${id}`, { method: "PUT", body: input }),
  deleteListing: (id) => request(`/listings/${id}`, { method: "DELETE" }),
  withdraw: (id) => request(`/listings/${id}/withdraw`, { method: "POST" }),
  release: (id) => request(`/listings/${id}/release`, { method: "POST" }),
  complete: (id) => request(`/listings/${id}/complete`, { method: "POST" }),
  requestBuy: (id, message, key) =>
    request(`/listings/${id}/requests`, { method: "POST", body: { message }, headers: { "Idempotency-Key": key } }),
  accept: (rid) => request(`/requests/${rid}/accept`, { method: "POST" }),
  reject: (rid) => request(`/requests/${rid}/reject`, { method: "POST" }),
  cancel: (rid) => request(`/requests/${rid}/cancel`, { method: "POST" }),
  notifications: (unreadOnly = false) => request(`/me/notifications${unreadOnly ? "?unread=1" : ""}`),
  unreadCount: () => request("/me/notifications/unread-count"),
  inbox: () => request("/me/messages"),
  messageUnreadCount: () => request("/me/messages/unread-count"),
  readNotification: (nid) => request(`/me/notifications/${nid}/read`, { method: "POST" }),
  readAllNotifications: () => request("/me/notifications/read-all", { method: "POST" }),
  favorite: (id) => request(`/listings/${id}/favorite`, { method: "PUT" }),
  unfavorite: (id) => request(`/listings/${id}/favorite`, { method: "DELETE" }),
  myFavorites: () => request("/me/favorites"),
  myListings: () => request("/me/listings"),
  myRequests: () => request("/me/requests"),
  bookSearch: (q) => request(`/books/search${qs({ q })}`),
  setCover: (id, url) => request(`/listings/${id}/cover`, { method: "POST", body: { url } }),
  uploadPhoto: (id, file) => request(`/listings/${id}/photos`, { method: "POST", body: file }),
  deletePhoto: (id, pid) => request(`/listings/${id}/photos/${pid}`, { method: "DELETE" }),
  messages: (rid) => request(`/requests/${rid}/messages`),
  sendMessage: (rid, body) => request(`/requests/${rid}/messages`, { method: "POST", body: { body } }),
  review: (rid, rating, comment) => request(`/requests/${rid}/review`, { method: "POST", body: { rating, comment } }),
  sellerReviews: (uid) => request(`/users/${uid}/reviews`),
  adminUsers: (q) => request(`/admin/users${qs({ q })}`),
  setSuspended: (uid, suspended) => request(`/admin/users/${uid}/suspension`, { method: "PATCH", body: { suspended } }),
  adminStats: () => request("/admin/stats"),
  report: (id, reason, detail) => request(`/listings/${id}/reports`, { method: "POST", body: { reason, detail } }),
  adminReports: (status) => request(`/admin/reports${qs({ status })}`),
  resolveReport: (rid, note) => request(`/admin/reports/${rid}/resolve`, { method: "POST", body: { note } }),
  dismissReport: (rid, note) => request(`/admin/reports/${rid}/dismiss`, { method: "POST", body: { note } }),
  setHidden: (id, hidden, reason) =>
    request(`/admin/listings/${id}/visibility`, { method: "PATCH", body: { hidden, reason } }),
};

export const LISTING_LABEL = { ON_SALE: "판매중", RESERVED: "예약중", SOLD: "거래완료", WITHDRAWN: "판매중지" };
export const REQUEST_LABEL = {
  PENDING: "대기중",
  ACCEPTED: "수락됨(예약)",
  REJECTED: "거절됨",
  CANCELED: "취소됨",
  COMPLETED: "거래완료",
};
export const CATEGORY_LABEL = { GENERAL: "교양", MAJOR: "전공", ELECTIVE: "일반선택" };
export const CONDITION_LABEL = { A: "상 · 거의 새것", B: "중 · 필기 조금", C: "하 · 필기·손상 많음" };
export const ACTION_LABEL = {
  CREATE: "판매 등록",
  UPDATE: "정보 수정",
  REQUEST: "구매 요청",
  ACCEPT: "요청 수락(예약)",
  REJECT: "요청 거절",
  CANCEL: "요청 취소",
  RELEASE: "예약 해제",
  COMPLETE: "거래 완료",
  WITHDRAW: "판매 중지",
  HIDE: "관리자 숨김",
  UNHIDE: "숨김 해제",
};
export const REPORT_REASON_LABEL = { FAKE: "허위 매물", INAPPROPRIATE: "부적절한 내용", SPAM: "광고·도배", OTHER: "기타" };
export const REPORT_STATUS_LABEL = { OPEN: "처리 대기", RESOLVED: "처리됨(숨김)", DISMISSED: "기각" };
export const stars = (n) => "★".repeat(Math.round(n)) + "☆".repeat(5 - Math.round(n));
export const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;
export const when = (iso) => new Date(iso).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" });

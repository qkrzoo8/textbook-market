// 교재 표지 찾기: 카카오(Daum) 책 검색 → 결과가 없거나 키가 없으면 Google Books.
// 표지는 서버가 정해진 이미지 주소에서만 내려받아 사진으로 저장한다(임의 주소 요청 방지).
import { ApiError } from "./errors.js";
import { MAX_PHOTO_BYTES } from "./photos.js";

const COVER_HOSTS = new Set([
  "search1.kakaocdn.net",
  "t1.daumcdn.net",
  "books.google.com",
  "books.googleusercontent.com",
]);
export const COVER_IMG_SRC = [...COVER_HOSTS].map((h) => `https://${h}`).join(" ");

const httpsUrl = (u) => (typeof u === "string" ? u.replace(/^http:\/\//, "https://") : "");

export function isAllowedCover(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && COVER_HOSTS.has(u.hostname) && !u.username && !u.password && !u.port;
  } catch {
    return false;
  }
}

export function createBooks({ kakaoKey = "", fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  const get = (url, headers = {}) => fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });

  async function kakao(q) {
    const url = `https://dapi.kakao.com/v3/search/book?size=10&query=${encodeURIComponent(q)}`;
    const res = await get(url, { Authorization: `KakaoAK ${kakaoKey}` });
    if (!res.ok) throw new Error(`kakao ${res.status}`);
    const data = await res.json();
    return (data.documents || []).map((d) => ({
      title: d.title,
      authors: d.authors || [],
      publisher: d.publisher || "",
      isbn: (d.isbn || "").split(" ").filter(Boolean).pop() || "",
      thumbnail: httpsUrl(d.thumbnail),
    }));
  }

  async function google(q) {
    const url = `https://www.googleapis.com/books/v1/volumes?maxResults=10&printType=books&q=${encodeURIComponent(q)}`;
    const res = await get(url);
    if (!res.ok) throw new Error(`google ${res.status}`);
    const data = await res.json();
    return (data.items || []).map(({ volumeInfo: v = {} }) => ({
      title: v.title || "",
      authors: v.authors || [],
      publisher: v.publisher || "",
      isbn: (v.industryIdentifiers || []).find((i) => i.type === "ISBN_13")?.identifier || "",
      thumbnail: httpsUrl(v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail),
    }));
  }

  return {
    async search(q) {
      let items = [];
      let source = "";
      let failed = 0;
      if (kakaoKey) {
        try {
          items = await kakao(q);
          source = "kakao";
        } catch {
          failed++;
        }
      }
      if (!items.length) {
        try {
          items = await google(q);
          source = "google";
        } catch {
          failed++;
        }
      }
      if (!items.length && failed && failed === (kakaoKey ? 2 : 1))
        throw new ApiError(502, "BOOK_SEARCH_FAILED", "책 검색 서비스에 연결하지 못했습니다. 잠시 후 다시 시도하거나 사진을 직접 올려주세요.");
      // 표지가 있고, 서버가 내려받을 수 있는 주소인 결과만 보여준다
      return { source, items: items.filter((b) => b.title && isAllowedCover(b.thumbnail)) };
    },

    async fetchCover(url) {
      if (!isAllowedCover(url)) throw new ApiError(400, "BAD_INPUT", "검색 결과의 표지 주소만 사용할 수 있습니다.");
      let res;
      try {
        res = await get(url);
      } catch {
        throw new ApiError(502, "COVER_FETCH_FAILED", "표지를 내려받지 못했습니다. 사진을 직접 올려주세요.");
      }
      // 리다이렉트로 다른 곳에 도착했다면 받지 않는다
      if (!res.ok || (res.url && !isAllowedCover(res.url)))
        throw new ApiError(502, "COVER_FETCH_FAILED", "표지를 내려받지 못했습니다. 사진을 직접 올려주세요.");
      if (Number(res.headers.get("content-length") || 0) > MAX_PHOTO_BYTES)
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "표지 이미지가 너무 큽니다.");
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_PHOTO_BYTES) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "표지 이미지가 너무 큽니다.");
      return buf;
    },
  };
}

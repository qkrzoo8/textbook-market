// 교재 표지 찾기: 카카오(Daum) 책 검색 → 결과가 없거나 키가 없으면 Google Books.
// 표지는 서버가 정해진 이미지 주소에서만 내려받아 사진으로 저장한다(임의 주소 요청 방지).
import { ApiError } from "./errors.js";
import { MAX_PHOTO_BYTES, sniffImage } from "./photos.js";
import { now } from "./db.js";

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
  const get = async (url, headers = {}) => {
    try {
      return await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      // "fetch failed" 만으로는 원인을 알 수 없어 연결 오류 코드(ENOTFOUND, ECONNREFUSED 등)를 붙인다
      const host = new URL(url).hostname;
      const why = e.name === "TimeoutError" ? "응답 시간 초과" : e.cause?.code || e.message;
      throw Object.assign(new Error(`${host} 연결 실패 (${why})`), { cause: e });
    }
  };

  async function kakao(q) {
    const url = `https://dapi.kakao.com/v3/search/book?size=10&query=${encodeURIComponent(q)}`;
    const res = await get(url, { Authorization: `KakaoAK ${kakaoKey}` });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`카카오 ${res.status} ${body.slice(0, 200)}`.trim());
    }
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
    if (!res.ok) throw new Error(`Google Books ${res.status}${res.status === 429 ? " (호출 한도 초과)" : ""}`);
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
      const reasons = kakaoKey ? [] : ["카카오 키(KAKAO_REST_API_KEY) 없음"];
      if (kakaoKey) {
        try {
          items = await kakao(q);
          source = "kakao";
        } catch (e) {
          reasons.push(e.message);
        }
      }
      if (!items.length) {
        try {
          items = await google(q);
          source = "google";
        } catch (e) {
          reasons.push(e.message);
        }
      }
      if (!items.length && reasons.length >= 2) {
        // 화면에는 짧게 알리고, 원인(reasons)은 서버 로그와 covers 명령 출력에 남긴다
        throw Object.assign(
          new ApiError(502, "BOOK_SEARCH_FAILED", "책 검색 서비스에 연결하지 못했습니다. 잠시 후 다시 시도하거나 사진을 직접 올려주세요."),
          { reasons },
        );
      }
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

// 사진이 하나도 없는 판매글(숨김 제외)에 교재명·저자로 찾은 첫 표지를 붙인다.
// 시드 데이터나 표지 기능이 생기기 전에 올라온 글을 채우는 운영용 작업 (npm run covers).
export async function attachMissingCovers(db, books, { log = () => {} } = {}) {
  const rows = db
    .prepare(
      `SELECT l.id, l.title, l.author FROM listings l
        WHERE l.hidden = 0 AND NOT EXISTS (SELECT 1 FROM listing_photos p WHERE p.listing_id = l.id) ORDER BY l.id`,
    )
    .all();
  const insert = db.prepare("INSERT INTO listing_photos(listing_id, mime, size, data, created_at) VALUES (?,?,?,?,?)");
  const count = db.prepare("SELECT COUNT(*) AS n FROM listing_photos WHERE listing_id = ?");
  let added = 0;
  for (const l of rows) {
    // 판에 따라 제목이 달라 "(C언어판)", "10판" 같은 꼬리는 떼고 찾는다
    const base = l.title.replace(/\(.*?\)|제?\d+\s*판/g, "").trim() || l.title;
    try {
      let { items } = await books.search(`${base} ${l.author || ""}`.trim());
      if (!items.length) ({ items } = await books.search(base));
      if (!items.length) {
        log(`- ${l.title}: 표지를 찾지 못함`);
        continue;
      }
      const buf = await books.fetchCover(items[0].thumbnail);
      const mime = sniffImage(buf);
      if (!mime) throw new Error("이미지가 아님");
      // 그사이 판매자가 사진을 올렸으면 건너뛴다
      if (count.get(l.id).n > 0) continue;
      insert.run(l.id, mime, buf.length, buf, now());
      added++;
      log(`✓ ${l.title} ← ${items[0].title}`);
    } catch (e) {
      log(`- ${l.title}: ${e.reasons ? e.reasons.join(" / ") : e.message}`);
    }
  }
  return { checked: rows.length, added };
}

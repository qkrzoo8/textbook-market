// SQLite 연결과 스키마. 과제 2의 sql.js(메모리 DB + 파일 덮어쓰기) 대신
// Node 내장 node:sqlite를 사용해 실제 파일 DB에서 트랜잭션을 보장한다.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  password_salt BLOB    NOT NULL,
  password_hash BLOB    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'USER' CHECK (role IN ('USER','ADMIN')),
  created_at    TEXT    NOT NULL
);

-- 단과대학 목록 (목록 화면 첫 단계에서 고른다)
CREATE TABLE IF NOT EXISTS colleges (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT    NOT NULL UNIQUE,
  name        TEXT    NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- 과목 목록: 단과대학 · 구분 · 학과별. 판매 등록 시 과목명 자동완성과 목록 필터에 쓴다.
CREATE TABLE IF NOT EXISTS courses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  college_id  INTEGER NOT NULL REFERENCES colleges(id),
  category    TEXT    NOT NULL CHECK (category IN ('GENERAL','MAJOR','ELECTIVE')),
  department  TEXT    NOT NULL DEFAULT '',
  name        TEXT    NOT NULL,
  UNIQUE (college_id, category, department, name)
);

CREATE TABLE IF NOT EXISTS listings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id     INTEGER NOT NULL REFERENCES users(id),
  title         TEXT    NOT NULL,
  author        TEXT    NOT NULL DEFAULT '',
  course        TEXT    NOT NULL DEFAULT '',
  condition     TEXT    NOT NULL CHECK (condition IN ('A','B','C')),
  price         INTEGER NOT NULL CHECK (price >= 0 AND price <= 1000000),
  description   TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'ON_SALE'
                CHECK (status IN ('ON_SALE','RESERVED','SOLD','WITHDRAWN')),
  hidden        INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  hidden_reason TEXT,
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id  INTEGER NOT NULL REFERENCES listings(id),
  buyer_id    INTEGER NOT NULL REFERENCES users(id),
  message     TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL DEFAULT 'PENDING'
              CHECK (status IN ('PENDING','ACCEPTED','REJECTED','CANCELED','COMPLETED')),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);

-- 같은 구매자가 같은 교재에 진행 중인 요청을 두 개 가질 수 없다 (중복 요청 방지의 DB 차원 보장)
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_request
  ON purchase_requests(listing_id, buyer_id)
  WHERE status IN ('PENDING','ACCEPTED');

-- 한 교재에 수락된(예약) 요청은 최대 하나
CREATE UNIQUE INDEX IF NOT EXISTS uq_one_accepted
  ON purchase_requests(listing_id)
  WHERE status = 'ACCEPTED';

-- 상태 변경 이력 (누가, 언제, 무엇을 바꿨는지)
CREATE TABLE IF NOT EXISTS listing_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id  INTEGER NOT NULL REFERENCES listings(id),
  actor_id    INTEGER NOT NULL REFERENCES users(id),
  action      TEXT    NOT NULL,
  detail      TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL
);

-- Idempotency-Key 로 같은 등록 요청이 두 번 처리되지 않게 한다
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id     INTEGER NOT NULL,
  key         TEXT    NOT NULL,
  scope       TEXT    NOT NULL,
  status_code INTEGER NOT NULL,
  body        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- 판매글 신고: 접수(OPEN) → 처리(RESOLVED, 글 숨김) / 기각(DISMISSED)
CREATE TABLE IF NOT EXISTS reports (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id      INTEGER NOT NULL REFERENCES listings(id),
  reporter_id     INTEGER NOT NULL REFERENCES users(id),
  reason          TEXT    NOT NULL CHECK (reason IN ('FAKE','INAPPROPRIATE','SPAM','OTHER')),
  detail          TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED','DISMISSED')),
  handled_by      INTEGER REFERENCES users(id),
  resolution_note TEXT    NOT NULL DEFAULT '',
  created_at      TEXT    NOT NULL,
  handled_at      TEXT
);

-- 같은 사용자가 같은 글을 처리 대기 중에 또 신고할 수 없다
CREATE UNIQUE INDEX IF NOT EXISTS uq_open_report
  ON reports(listing_id, reporter_id)
  WHERE status = 'OPEN';

-- 거래 후기: 거래 완료된 요청의 구매자만, 요청 하나당 한 번
CREATE TABLE IF NOT EXISTS reviews (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id  INTEGER NOT NULL UNIQUE REFERENCES purchase_requests(id),
  listing_id  INTEGER NOT NULL REFERENCES listings(id),
  seller_id   INTEGER NOT NULL REFERENCES users(id),
  buyer_id    INTEGER NOT NULL REFERENCES users(id),
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_reviews_seller ON reviews(seller_id);

-- 알림: 내 교재·요청의 상태가 바뀌면 상대방에게 남긴다 (상태 변경과 같은 트랜잭션)
CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  type        TEXT    NOT NULL,
  listing_id  INTEGER REFERENCES listings(id),
  message     TEXT    NOT NULL,
  read_at     TEXT,
  created_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_notifications_user ON notifications(user_id, read_at);

-- 쪽지: 구매 요청 하나에 묶인 판매자·구매자 사이의 메시지
CREATE TABLE IF NOT EXISTS request_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id  INTEGER NOT NULL REFERENCES purchase_requests(id),
  sender_id   INTEGER NOT NULL REFERENCES users(id),
  body        TEXT    NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  created_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_request_messages ON request_messages(request_id, id);

-- 쪽지 읽음 기록: 대화(요청)마다 사용자가 마지막으로 본 쪽지 id. 쪽지함의 안 읽은 수에 쓴다
CREATE TABLE IF NOT EXISTS request_message_reads (
  request_id    INTEGER NOT NULL REFERENCES purchase_requests(id),
  user_id       INTEGER NOT NULL REFERENCES users(id),
  last_read_id  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (request_id, user_id)
);

-- 교재 사진: 판매글당 최대 5장. 파일 대신 DB(BLOB)에 넣어 글 삭제·백업과 한 번에 처리한다
CREATE TABLE IF NOT EXISTS listing_photos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id  INTEGER NOT NULL REFERENCES listings(id),
  mime        TEXT    NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  size        INTEGER NOT NULL,
  data        BLOB    NOT NULL,
  created_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_listing_photos ON listing_photos(listing_id, id);

-- 찜: 사용자당 교재당 하나
CREATE TABLE IF NOT EXISTS favorites (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  listing_id  INTEGER NOT NULL REFERENCES listings(id),
  created_at  TEXT    NOT NULL,
  PRIMARY KEY (user_id, listing_id)
);

-- 로그인 실패 기록: 짧은 시간에 많이 틀리면 잠시 막는다
CREATE TABLE IF NOT EXISTS login_failures (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT    NOT NULL,
  created_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_login_failures ON login_failures(email, created_at);

CREATE INDEX IF NOT EXISTS ix_reports_status ON reports(status);
CREATE INDEX IF NOT EXISTS ix_requests_listing ON purchase_requests(listing_id);
CREATE INDEX IF NOT EXISTS ix_requests_buyer   ON purchase_requests(buyer_id);
CREATE INDEX IF NOT EXISTS ix_listings_seller  ON listings(seller_id);
CREATE INDEX IF NOT EXISTS ix_events_listing   ON listing_events(listing_id);
`;

// 기본 단과대학. code 는 API·URL 에서 쓰는 고정 값, name 은 화면 표시용.
export const DEFAULT_COLLEGES = [
  ["HUM", "인문대학"],
  ["SOC", "사회과학대학"],
  ["BIZ", "상과대학"],
  ["SCI", "자연과학대학"],
  ["ENG", "공과대학"],
  ["AGR", "농업생명과학대학"],
  ["EDU", "사범대학"],
  ["HEC", "생활과학대학"],
  ["ART", "예술대학"],
  ["MED", "의과대학"],
  ["DEN", "치과대학"],
  ["NUR", "간호대학"],
  ["PHA", "약학대학"],
  ["VET", "수의과대학"],
  ["ENV", "환경생명자원대학"],
  ["GLB", "글로벌융합대학"],
  ["ETC", "공통·기타"],
];

// 이미 만들어진 DB 파일에도 새 컬럼을 추가하는 간단한 마이그레이션
const MIGRATIONS = [
  ["listings", "college_id", "INTEGER REFERENCES colleges(id)"],
  ["listings", "category", "TEXT CHECK (category IN ('GENERAL','MAJOR','ELECTIVE'))"],
  ["listings", "department", "TEXT NOT NULL DEFAULT ''"],
  ["users", "suspended", "INTEGER NOT NULL DEFAULT 0"],
];
function migrate(db) {
  for (const [table, column, type] of MIGRATIONS) {
    const exists = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
    if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  db.exec("CREATE INDEX IF NOT EXISTS ix_listings_college ON listings(college_id, category)");
  // 교양은 단과대학과 무관하도록 바꾸면서, 예전에 단과대학을 골라 등록한 교양 글도 정리한다 (여러 번 실행해도 같음)
  db.exec("UPDATE listings SET college_id = NULL, department = '' WHERE category = 'GENERAL' AND college_id IS NOT NULL");
}

function seedColleges(db) {
  const insert = db.prepare("INSERT OR IGNORE INTO colleges(code, name, sort_order) VALUES (?,?,?)");
  DEFAULT_COLLEGES.forEach(([code, name], i) => insert.run(code, name, i + 1));
}

// seed/courses.csv 를 읽어 과목 테이블에 없는 것만 추가한다. CSV에 줄을 더하면 다음 시작 때 반영된다.
const COURSES_CSV = fileURLToPath(new URL("../seed/courses.csv", import.meta.url));
export function loadCourses(db, file = COURSES_CSV) {
  if (!existsSync(file)) return 0;
  const lines = readFileSync(file, "utf8").split(/\r?\n/).slice(1).filter((l) => l.trim());
  const college = db.prepare("SELECT id FROM colleges WHERE code = ?");
  const insert = db.prepare("INSERT OR IGNORE INTO courses(college_id, category, department, name) VALUES (?,?,?,?)");
  let added = 0;
  db.exec("BEGIN");
  try {
    for (const line of lines) {
      const [code, category, department = "", name] = line.split(",").map((v) => v.trim());
      const c = college.get(code);
      if (!c || !name || !["GENERAL", "MAJOR", "ELECTIVE"].includes(category)) continue;
      added += Number(insert.run(c.id, category, department, name).changes);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return added;
}

export function openDb(file = process.env.DB_FILE || "data/market.sqlite") {
  if (file !== ":memory:") mkdirSync(dirname(resolve(file)), { recursive: true });
  const db = new DatabaseSync(file === ":memory:" ? file : resolve(file));
  db.exec("PRAGMA foreign_keys = ON;");
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 3000;");
  db.exec(SCHEMA);
  migrate(db);
  seedColleges(db);
  loadCourses(db);
  return db;
}

// 여러 변경을 하나의 작업으로 묶는다. fn 안에서 예외가 나면 전부 되돌린다.
export function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export const now = () => new Date().toISOString();

// LIKE 검색어: %, _, \ 를 글자 그대로 찾도록 이스케이프한다 (SQL 에서 ESCAPE '\' 와 함께 사용)
export const likePattern = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

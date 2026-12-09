// 시연용 데이터: 관리자 1, 판매자 1, 구매자 2 계정과 여러 상태의 교재.
// 이미 계정이 있으면 아무것도 하지 않는다. 사용: npm run seed (SEED_PASSWORD 필요)
import "dotenv/config";
import { openDb } from "../src/db.js";
import { createUserRepo } from "../src/users.js";
import { createMarket } from "../src/market.js";
import { createReports } from "../src/reports.js";
import { createReviews } from "../src/reviews.js";

const password = process.env.SEED_PASSWORD;
if (!password || password.length < 8 || password.startsWith("REPLACE")) {
  console.error("SEED_PASSWORD 환경변수(8자 이상)를 .env 에 설정하세요.");
  process.exit(1);
}
const db = openDb();
if (db.prepare("SELECT COUNT(*) AS n FROM users").get().n > 0) {
  console.log("이미 데이터가 있어 시드를 건너뜁니다. 처음부터 다시 하려면 DB 파일을 지우세요.");
  process.exit(0);
}
const users = createUserRepo(db);
const market = createMarket(db);
const admin = users.create({ email: "admin@book.test", name: "관리자", password, role: "ADMIN" });
const seller = users.create({ email: "seller@book.test", name: "김판매", password });
const buyer = users.create({ email: "buyer@book.test", name: "이구매", password });
const buyer2 = users.create({ email: "buyer2@book.test", name: "박학생", password });

const L = (title, author, course, condition, price, description) =>
  market.createListing({ title, author, course, condition, price, description }, seller);

L("자료구조 (C언어판)", "천인국", "자료구조", "A", 15000, "필기 거의 없음. 직거래는 공대 7호관.");
const os = L("운영체제 10판", "Silberschatz", "운영체제", "B", 22000, "형광펜 일부 있음.");
const db1 = L("데이터베이스 시스템", "Elmasri", "데이터베이스", "B", 18000, "");
const net = L("컴퓨터 네트워킹 하향식 접근", "Kurose", "컴퓨터네트워크", "C", 9000, "표지 손상, 내용은 깨끗함.");

// 운영체제: 구매 요청 2건 (대기중)
market.createRequest(os.id, { message: "내일 오후에 가능할까요?" }, buyer);
market.createRequest(os.id, { message: "구매 원합니다." }, buyer2);
// 데이터베이스: 요청 수락 → 예약중
const r = market.createRequest(db1.id, { message: "바로 살게요" }, buyer);
market.acceptRequest(r.id, seller);
// 네트워크: 거래 완료
const r2 = market.createRequest(net.id, { message: "" }, buyer2);
market.acceptRequest(r2.id, seller);
market.complete(net.id, seller);
createReviews(db).create(r2.id, { rating: 5, comment: "약속 시간 잘 지켜주셨어요" }, buyer2);
// 자료구조 교재에 신고 1건 (관리자 신고함 시연용)
const first = db.prepare("SELECT id FROM listings ORDER BY id LIMIT 1").get();
createReports(db).create(first.id, { reason: "OTHER", detail: "가격이 너무 낮아 확인 부탁드려요" }, buyer2);
// 관리자 계정 생성 확인용 출력
console.log("시드 완료:", [admin, seller, buyer, buyer2].map((u) => `${u.email}(${u.role})`).join(", "));

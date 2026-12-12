// 실제 브라우저로 핵심 흐름을 따라가며 화면 캡처를 남긴다.
// 준비: 서버 실행 + npm run seed (시드 직후 상태에서 실행)
// 실행: BASE_URL=http://127.0.0.1:8000 SEED_PASSWORD=... CHROME_PATH=/path/to/chrome npm run flow
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const B = (process.env.BASE_URL || "http://127.0.0.1:8000").replace(/\/$/, "") + "/";
const PW = process.env.SEED_PASSWORD;
const OUT = process.env.OUT_DIR || "screenshots";
if (!PW) throw new Error("SEED_PASSWORD 환경변수가 필요합니다.");
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : "chrome",
  args: ["--no-sandbox"],
});
const errors = [];
const step = (msg) => console.log("✓", msg);

async function session(email) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "ko-KR" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => d.accept(d.type() === "prompt" ? "시연" : undefined));
  await p.goto(B + "#/login");
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.click("form button");
  await p.waitForSelector(".me-link");
  return p;
}
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });

try {
  // 1. 교양 · 전공 · 일반선택 → (교양은 바로 목록) / 전공 → 단과대학
  const buyer = await session("buyer2@book.test");
  await buyer.goto(B);
  await buyer.waitForSelector(".category");
  await shot(buyer, "01_구분");
  await buyer.click(".category.general");
  await buyer.waitForSelector(".item");
  await shot(buyer, "01b_교양");
  step("교양 → 단과대학 없이 목록");
  await buyer.goto(B);
  await buyer.click(".category.major");
  await buyer.waitForSelector(".college");
  await shot(buyer, "01c_전공_단과대학");
  await buyer.click("text=공과대학");
  await buyer.waitForSelector(".item");
  await shot(buyer, "02_공과대학_전공");
  step("전공 → 단과대학 → 목록");

  // 2. 구매 요청
  await buyer.click("text=자료구조 (C언어판)");
  await buyer.fill("textarea", "내일 3시 가능해요");
  await buyer.click("text=구매 요청 보내기");
  await buyer.waitForSelector("text=요청 취소");
  await shot(buyer, "03_구매요청");
  step("구매 요청");

  // 3. 판매자 수락 → 예약
  const seller = await session("seller@book.test");
  await seller.goto(B + "#/my/listings");
  await seller.click("text=자료구조 (C언어판)");
  await seller.click(".req button:has-text('수락')");
  await seller.waitForSelector("text=예약중입니다");
  await shot(seller, "04_수락_예약");
  step("판매자 수락(예약)");

  // 3-1. 예약 후 쪽지로 약속 잡기
  await buyer.reload();
  await buyer.fill(".chat-form input", "내일 3시 공대 7호관 앞에서 뵐까요?");
  await buyer.click(".chat-form button");
  await buyer.waitForSelector(".bubble.mine");
  await seller.reload();
  await seller.click(".req button:has-text('쪽지')");
  await seller.waitForSelector(".bubble:has-text('공대 7호관')");
  await seller.fill(".chat-form input", "네 좋아요!");
  await seller.click(".chat-form button");
  await seller.waitForSelector(".bubble.mine:has-text('네 좋아요')");
  await shot(seller, "04b_쪽지");
  step("쪽지 주고받기");

  // 3-2. 구매자 쪽지함: 사이드바에 안 읽은 수, 대화를 열면 사라짐
  await buyer.goto(B + "#/");
  await buyer.waitForSelector("a[href='#/messages'] .nav-count");
  await buyer.click("a[href='#/messages']");
  await buyer.click(".convo.unread");
  await buyer.waitForSelector(".inbox-chat .bubble:has-text('네 좋아요')");
  await buyer.waitForFunction(() => !document.querySelector("a[href='#/messages'] .nav-count"), null, { timeout: 35000 });
  await shot(buyer, "04c_쪽지함");
  step("쪽지함에서 안 읽은 쪽지 확인");

  // 4. 예약된 책에는 다른 구매자가 요청할 수 없음
  const other = await session("buyer@book.test");
  await other.goto(seller.url());
  await other.waitForSelector("text=예약중이라 새 요청을 받을 수 없습니다");
  await shot(other, "05_예약중_요청불가");
  step("예약된 교재는 새 요청 불가");

  // 5. 거래 완료 → 후기
  await seller.click("button:has-text('거래 완료')");
  await seller.waitForSelector("text=종료된 거래입니다");
  await buyer.goto(seller.url());
  await buyer.waitForSelector("text=후기 남기기");
  await buyer.click("button:has-text('후기 남기기')");
  await buyer.waitForSelector("text=남긴 평점");
  await shot(buyer, "06_거래완료_후기");
  step("거래 완료와 후기");

  // 5-1. 사진을 붙여 새 교재 등록 (사진 파일은 화면 일부를 캡처해 만든다)
  const photo = await seller.screenshot({ clip: { x: 0, y: 0, width: 640, height: 480 } });
  await seller.goto(B + "#/sell");
  await seller.fill("label:has-text('교재명') input", "사진 붙인 운영체제");
  await seller.click("fieldset.segmented label:has-text('전공')");
  await seller.selectOption("select >> nth=0", "ENG");
  await seller.setInputFiles(".photo-add input", { name: "book.png", mimeType: "image/png", buffer: photo });
  await seller.waitForSelector(".photo-grid img");
  await seller.click("button:has-text('등록하기')");
  await seller.waitForSelector(".gallery img");
  await shot(seller, "06b_사진_등록");
  step("사진 붙여 판매 등록");

  // 6. 관리자 신고함
  const admin = await session("admin@book.test");
  await admin.goto(B + "#/admin");
  await admin.waitForSelector(".stats");
  await admin.click("button.tab:has-text('신고함')");
  await admin.waitForSelector("tbody tr");
  await shot(admin, "07_관리자_신고함");
  step("관리자 신고함");

  if (errors.length) throw new Error("브라우저 오류: " + errors.join(" / "));
  console.log(`\n모든 단계 통과. 캡처: ${OUT}/`);
} finally {
  await browser.close();
}

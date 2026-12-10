// 사진이 없는 판매글에 실제 표지를 붙인다:  npm run covers
// 카카오 키(KAKAO_REST_API_KEY)가 있으면 카카오, 없으면 Google Books 로 찾는다.
import "dotenv/config";
import { openDb } from "../src/db.js";
import { createBooks, attachMissingCovers } from "../src/books.js";

const db = openDb();
const books = createBooks({ kakaoKey: process.env.KAKAO_REST_API_KEY || "" });
const { checked, added } = await attachMissingCovers(db, books, { log: console.log });
console.log(`표지 붙이기: 사진 없는 글 ${checked}개 중 ${added}개에 표지를 붙였습니다.`);
db.close();

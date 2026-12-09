// 사용: node deploy/backup.mjs <원본 DB> <백업 파일>
// VACUUM INTO 는 서버가 실행 중이어도 일관된 사본을 만든다.
import { DatabaseSync } from "node:sqlite";
const [src, out] = process.argv.slice(2);
if (!src || !out) throw new Error("사용: node deploy/backup.mjs <원본 DB> <백업 파일>");
const db = new DatabaseSync(src, { readOnly: true });
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();

// 실행 진입점. API와 빌드된 Vue 화면(frontend-vue/dist)을 한 포트에서 제공한다.
import "dotenv/config";
import express from "express";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.js";
import { createApp } from "./app.js";

const db = openDb();
let httpServer; // shutdown() 에서 닫기 위해 보관
const app = createApp({
  db,
  jwtSecret: process.env.JWT_SECRET,
  tokenTtl: Number(process.env.TOKEN_TTL ?? 7200),
  log: process.env.ACCESS_LOG !== "0",
  kakaoKey: process.env.KAKAO_REST_API_KEY || "",
});

const dist = resolve(dirname(fileURLToPath(import.meta.url)), process.env.STATIC_DIR || "../../frontend-vue/dist");
if (existsSync(dist)) {
  // API 이외의 경로는 Vue 화면으로
  const root = express();
  root.use(express.static(dist));
  root.use(app);
  root.get(/^(?!\/api\/).*/, (_, res) => res.sendFile(resolve(dist, "index.html")));
  start(root, true);
} else start(app, false);

function start(server, withStatic) {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 8000);
  httpServer = server.listen(port, host, (error) => {
    if (error) {
      console.error("서버 시작 실패:", error.message);
      process.exitCode = 1;
      return;
    }
    console.log(`중고 교재 거래 서버 http://${host}:${port}${withStatic ? " (화면 포함)" : " (API만)"}`);
  });
}

// systemctl stop/restart 때 진행 중인 요청을 마치고 DB를 닫은 뒤 종료한다
function shutdown(signal) {
  console.log(`${signal} 받음: 서버를 종료합니다.`);
  setTimeout(() => process.exit(1), 5000).unref(); // 5초 안에 끝나지 않으면 강제 종료
  httpServer.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

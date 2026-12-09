// docs/report.md → docs/report.pdf
// 마크다운을 HTML로 바꾸고, mermaid 다이어그램을 브라우저에서 그린 뒤 PDF로 저장한다.
// 실행: cd e2e && npm install && npm run report   (CHROME_PATH 로 크롬 위치 지정 가능)
import { chromium } from "playwright-core";
import { marked } from "marked";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const docs = join(here, "..", "docs");
const md = readFileSync(join(docs, "report.md"), "utf8").replace(/<!-- section:\d+ -->/g, "");

// ```mermaid 블록은 <pre class="mermaid"> 로 남겨 브라우저에서 그린다
const renderer = new marked.Renderer();
const baseCode = renderer.code.bind(renderer);
renderer.code = (token) =>
  token.lang === "mermaid" ? `<pre class="mermaid">${token.text}</pre>` : baseCode(token);
const body = marked.parse(md, { renderer });

const mermaidJs = readFileSync(join(here, "node_modules/mermaid/dist/mermaid.min.js"), "utf8");
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><base href="file://${docs}/">
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font-family: "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif; font-size: 10.5pt; line-height: 1.6; color: #17233a; }
  h1 { font-size: 22pt; margin: 0 0 8pt; }
  h2 { font-size: 15pt; border-bottom: 2px solid #2455ad; padding-bottom: 3pt; margin-top: 22pt; page-break-after: avoid; }
  h3 { font-size: 12pt; margin-top: 14pt; page-break-after: avoid; }
  table { border-collapse: collapse; width: 100%; margin: 6pt 0 10pt; font-size: 9pt; page-break-inside: auto; }
  tr { page-break-inside: avoid; }
  th, td { border: 1px solid #cdd5e2; padding: 4pt 6pt; vertical-align: top; text-align: left; }
  th { background: #eef2fa; }
  code { font-family: Menlo, Consolas, monospace; font-size: 8.5pt; background: #f2f4f8; padding: 0 3px; border-radius: 3px; }
  pre:not(.mermaid) { background: #f6f8fc; padding: 8pt; font-size: 8.5pt; overflow: hidden; white-space: pre-wrap; }
  pre.mermaid { text-align: center; page-break-inside: avoid; background: none; margin: 6pt 0; }
  pre.mermaid svg { max-height: 270px; max-width: 100%; }
  td img { max-width: 100%; max-height: 210px; border: 1px solid #dfe5ee; }
</style></head><body>${body}
<script>${mermaidJs}</script>
<script>
  mermaid.initialize({ startOnLoad: false, theme: "neutral", fontFamily: "sans-serif" });
  mermaid.run().then(() => (window.__done = true)).catch((e) => { window.__error = String(e); window.__done = true; });
</script></body></html>`;

const tmp = join(docs, ".report.html");
writeFileSync(tmp, html);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : "chrome",
  args: ["--no-sandbox", "--allow-file-access-from-files"],
});
try {
  const page = await browser.newPage();
  await page.goto("file://" + tmp);
  await page.waitForFunction(() => window.__done, null, { timeout: 30000 });
  const err = await page.evaluate(() => window.__error);
  if (err) throw new Error("mermaid 오류: " + err);
  await page.pdf({
    path: join(docs, "report.pdf"),
    format: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: '<div style="font-size:8pt;width:100%;text-align:center;color:#888"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    margin: { top: "16mm", bottom: "18mm", left: "14mm", right: "14mm" },
  });
  console.log("docs/report.pdf 생성 완료");
} finally {
  await browser.close();
}

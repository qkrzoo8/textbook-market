// 화면 공통 상태: 알림 메시지, 처리 중 여부, 간단한 해시 라우팅
import { reactive } from "vue";

export const ui = reactive({ message: "", kind: "info", busy: false, loading: 0, route: parse() });

function parse() {
  const [path, query = ""] = (location.hash.replace(/^#/, "") || "/").split("?");
  return { path, parts: path.split("/").filter(Boolean), query: new URLSearchParams(query) };
}
// 코드에서 go() 로 옮긴 직후에 띄운 성공 메시지는 hashchange 에서 지우지 않는다
// (hashchange 는 run() 의 성공 알림보다 늦게 와서, 예전에는 "등록 완료" 같은 문구가 바로 사라졌다)
let keepNext = false;
window.addEventListener("hashchange", () => {
  ui.route = parse();
  // 화면을 옮기면 지난 성공 메시지는 지운다 (오류는 읽을 수 있게 남긴다)
  if (keepNext) keepNext = false;
  else if (ui.kind === "ok") ui.message = "";
});
export function go(path) {
  if (ui.kind === "ok") ui.message = "";
  if (location.hash !== `#${path}`) keepNext = true;
  location.hash = path;
}

let timer;
export function notify(message, kind = "info") {
  ui.message = message;
  ui.kind = kind;
  // 성공 메시지는 5초 뒤 자동으로 사라진다
  clearTimeout(timer);
  if (kind === "ok") timer = setTimeout(() => ui.message === message && (ui.message = ""), 5000);
}

// 버튼 연타 방지: 처리 중이면 새 작업을 받지 않고, 실패 이유를 화면에 보여준다
export async function run(action, success) {
  if (ui.busy) return false;
  ui.busy = true;
  try {
    await action();
    if (success) notify(success, "ok");
    return true;
  } catch (e) {
    notify(e.message, "error");
    if (e.status === 401) go("/login");
    return false;
  } finally {
    ui.busy = false;
  }
}

// 화면 데이터 불러오기. 버튼 작업(run)과 달리 서로 막지 않아 여러 개가 동시에 실행될 수 있다.
export async function fetchData(action) {
  ui.loading++;
  try {
    await action();
    return true;
  } catch (e) {
    notify(e.message, "error");
    if (e.status === 401) go("/login");
    return false;
  } finally {
    ui.loading--;
  }
}

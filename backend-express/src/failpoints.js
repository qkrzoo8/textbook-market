// 테스트 전용 고장 주입 지점. "처리 도중 오류" 상황에서 트랜잭션이 되돌려지는지
// 자동화 테스트로 확인하기 위해 사용한다. NODE_ENV=test 일 때만 동작한다.
const active = new Set();
export function enableFailpoint(name) {
  if (process.env.NODE_ENV !== "test") throw new Error("failpoint는 테스트에서만 사용합니다.");
  active.add(name);
}
export function clearFailpoints() {
  active.clear();
}
export function failpoint(name) {
  if (active.has(name)) throw new Error(`failpoint: ${name}`);
}

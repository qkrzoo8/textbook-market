// 입력 검사. 과제 2의 fields() 를 확장해 선택 필드·정수·열거형을 지원한다.
import { ApiError } from "./errors.js";

const bad = (msg) => new ApiError(400, "BAD_INPUT", msg);

// spec: { name: { type: 'string'|'int'|'enum'|'bool', max, min, required, values, label } }
export function parseBody(body, spec) {
  if (!body || Array.isArray(body) || typeof body !== "object") throw bad("JSON 객체를 보내세요.");
  const unknown = Object.keys(body).filter((k) => !(k in spec));
  if (unknown.length) throw bad(`허용되지 않은 필드: ${unknown.join(", ")}`);
  const out = {};
  for (const [k, rule] of Object.entries(spec)) {
    const v = body[k];
    const label = rule.label ?? k;
    if (v === undefined || v === null || v === "") {
      if (rule.required) throw bad(`${label}을(를) 입력하세요.`);
      if (rule.default !== undefined) out[k] = rule.default;
      continue;
    }
    if (rule.type === "string") {
      if (typeof v !== "string") throw bad(`${label} 형식이 올바르지 않습니다.`);
      const s = rule.raw ? v : v.trim();
      if (rule.required && !s.trim()) throw bad(`${label}을(를) 입력하세요.`);
      const len = [...s].length;
      if (rule.min && len < rule.min) throw bad(`${label}은(는) ${rule.min}자 이상이어야 합니다.`);
      if (rule.max && len > rule.max) throw bad(`${label}은(는) ${rule.max}자 이하여야 합니다.`);
      if (rule.pattern && !rule.pattern.test(s)) throw bad(`${label} 형식이 올바르지 않습니다.`);
      out[k] = s;
    } else if (rule.type === "int") {
      if (typeof v !== "number" || !Number.isSafeInteger(v)) throw bad(`${label}은(는) 정수여야 합니다.`);
      if (rule.min !== undefined && v < rule.min) throw bad(`${label}은(는) ${rule.min} 이상이어야 합니다.`);
      if (rule.max !== undefined && v > rule.max) throw bad(`${label}은(는) ${rule.max} 이하여야 합니다.`);
      out[k] = v;
    } else if (rule.type === "enum") {
      if (!rule.values.includes(v)) throw bad(`${label} 값이 올바르지 않습니다.`);
      out[k] = v;
    } else if (rule.type === "bool") {
      if (typeof v !== "boolean") throw bad(`${label}은(는) true/false 여야 합니다.`);
      out[k] = v;
    }
  }
  return out;
}

export function idParam(value) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw bad("ID는 양의 정수여야 합니다.");
  return Number(value);
}

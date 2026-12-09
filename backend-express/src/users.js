// 회원 저장소. 과제 2에서는 Alice/Bob 두 계정을 메모리에 고정했지만,
// 텀프로젝트에서는 회원가입을 지원하고 DB에 scrypt 해시로 저장한다.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { ApiError } from "./errors.js";
import { now } from "./db.js";

const KEYLEN = 32;
const hashPassword = (password, salt) => scryptSync(password, salt, KEYLEN);
// 존재하지 않는 이메일일 때도 같은 시간만큼 계산하도록 쓰는 더미 값 (과제 2 방식 유지)
const DUMMY_SALT = randomBytes(16);
const DUMMY_HASH = hashPassword("dummy-password", DUMMY_SALT);

export function toPublic(row) {
  return row ? { id: row.id, name: row.name, email: row.email, role: row.role, suspended: Boolean(row.suspended) } : null;
}

export function createUserRepo(db) {
  const byId = db.prepare("SELECT * FROM users WHERE id = ?");
  const byEmail = db.prepare("SELECT * FROM users WHERE email = ?");
  const insert = db.prepare(
    "INSERT INTO users(email,name,password_salt,password_hash,role,created_at) VALUES (?,?,?,?,?,?)",
  );
  return {
    findPublic: (id) => toPublic(byId.get(id)),
    create({ email, name, password, role = "USER" }) {
      if (byEmail.get(email)) throw new ApiError(409, "EMAIL_TAKEN", "이미 가입된 이메일입니다.");
      const salt = randomBytes(16);
      try {
        const r = insert.run(email, name, salt, hashPassword(password, salt), role, now());
        return toPublic(byId.get(Number(r.lastInsertRowid)));
      } catch (e) {
        // 동시에 같은 이메일로 가입한 경우 UNIQUE 제약이 최종 방어선이 된다
        if (String(e.message).includes("UNIQUE")) throw new ApiError(409, "EMAIL_TAKEN", "이미 가입된 이메일입니다.");
        throw e;
      }
    },
    // 이름 변경
    rename(id, name) {
      db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, id);
      return toPublic(byId.get(id));
    },

    // 비밀번호 변경: 현재 비밀번호가 맞아야 하고, 새 비밀번호는 달라야 한다
    changePassword(id, currentPassword, newPassword) {
      const u = byId.get(id);
      const ok = timingSafeEqual(hashPassword(currentPassword, u.password_salt), Buffer.from(u.password_hash));
      if (!ok) throw new ApiError(400, "WRONG_PASSWORD", "현재 비밀번호가 맞지 않습니다.");
      if (currentPassword === newPassword) throw new ApiError(400, "SAME_PASSWORD", "새 비밀번호가 현재 비밀번호와 같습니다.");
      const salt = randomBytes(16);
      db.prepare("UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?").run(salt, hashPassword(newPassword, salt), id);
    },

    verify(email, password) {
      const u = byEmail.get(email);
      const ok = timingSafeEqual(
        hashPassword(password, u ? u.password_salt : DUMMY_SALT),
        u ? Buffer.from(u.password_hash) : DUMMY_HASH,
      );
      return u && ok ? toPublic(u) : null;
    },
  };
}

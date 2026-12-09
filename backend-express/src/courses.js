// 과목 조회: 단과대학·구분·학과·검색어로 좁힌다. 각 과목의 판매중 교재 수도 함께 준다.
import { ApiError } from "./errors.js";
import { likePattern } from "./db.js";

export function createCourses(db) {
  return {
    search({ college = "", category = "", department = "", q = "" } = {}) {
      const where = [];
      const args = [];
      if (college) {
        where.push("c.code = ?");
        args.push(college);
      }
      if (category) {
        where.push("k.category = ?");
        args.push(category);
      }
      if (department) {
        where.push("k.department = ?");
        args.push(department);
      }
      if (q) {
        where.push("k.name LIKE ? ESCAPE '\\'");
        args.push(likePattern(q));
      }
      return db
        .prepare(
          `SELECT k.id, k.name, k.department, k.category, c.code AS college_code, c.name AS college_name,
                  (SELECT COUNT(*) FROM listings l
                    WHERE l.college_id = k.college_id AND l.course = k.name AND l.status = 'ON_SALE' AND l.hidden = 0) AS on_sale
             FROM courses k JOIN colleges c ON c.id = k.college_id
            ${where.length ? "WHERE " + where.join(" AND ") : ""}
            ORDER BY on_sale DESC, c.sort_order, k.department, k.name LIMIT 100`,
        )
        .all(...args)
        .map((r) => ({
          id: r.id,
          name: r.name,
          department: r.department,
          category: r.category,
          college: { code: r.college_code, name: r.college_name },
          onSale: r.on_sale,
        }));
    },

    departments(collegeCode) {
      const c = db.prepare("SELECT id FROM colleges WHERE code = ?").get(collegeCode);
      if (!c) throw new ApiError(404, "NOT_FOUND", "단과대학을 찾을 수 없습니다.");
      return db
        .prepare("SELECT DISTINCT department FROM courses WHERE college_id = ? AND department <> '' ORDER BY department")
        .all(c.id)
        .map((r) => r.department);
    },
  };
}

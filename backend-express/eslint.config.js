// 코드 검사 설정: 사용하지 않는 변수, 정의되지 않은 변수 등을 잡는다
import js from "@eslint/js";
import globals from "globals";

export default [
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node } },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_|^next$" }],
      eqeqeq: ["error", "always"],
      "prefer-const": "error",
    },
  },
];

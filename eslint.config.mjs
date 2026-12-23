// Lint rules kept to ones that catch real defects. Style is not enforced here.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: [".next/**", ".screen-bundle/**", "node_modules/**", "docs/**", "public/**", "mobile/**", "next-env.d.ts", "scripts/**", "journey/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "@typescript-eslint/no-explicit-any": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      // Regexes in lib/docintel.ts carry harmless escapes; rewriting them would risk changing what they match.
      "no-useless-escape": "off",
      "no-constant-condition": "off",
      eqeqeq: ["error", "always", { null: "ignore" }],
    },
  },
);

import tseslint from "typescript-eslint";

const NO_PROMISE_CHAINS = {
  selector: "CallExpression[callee.property.name='then'][arguments.0.type=/Function/]",
  message: "Use async/await (blueprint 10.3).",
};

/** The one lint standard for every Node package (blueprint 10). */
export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/ban-ts-comment": "error",
      "no-restricted-syntax": ["error", NO_PROMISE_CHAINS],
      "no-empty": ["error", { allowEmptyCatch: false }],
    },
  },
  // `declare global { namespace Express }` is the only way to extend Express's Request type.
  { files: ["**/*.d.ts"], rules: { "@typescript-eslint/no-namespace": "off" } },
);

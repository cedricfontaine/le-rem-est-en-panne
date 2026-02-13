// Temporary workaround: Use minimal ESLint config until eslint-config-next supports ESLint 10
// eslint-config-next uses eslint-plugin-react which is not yet compatible with ESLint 10
// See: https://github.com/jsx-eslint/eslint-plugin-react/issues/3977
// This config uses only ESLint core rules that are compatible with ESLint 10

import js from "@eslint/js";

export default [
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "dist/**",
      "scripts/**",
      "**/*.config.js",
      "**/*.config.mjs",
    ],
  },
  {
    files: ["**/*.js", "**/*.jsx", "**/*.ts", "**/*.tsx", "**/*.mjs"],
    ...js.configs.recommended,
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "no-undef": "error",
    },
  },
];

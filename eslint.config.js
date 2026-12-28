import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";

export default [
  { ignores: ["**/dist/**", ".claude/**"] },
  {
    files: ["**/*.ts"],
    languageOptions: { parser: tsparser, sourceType: "module" },
    plugins: { "@typescript-eslint": tseslint },
    rules: {
      ...tseslint.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  // The one connection pool lives in packages/db. An app takes it from there,
  // so that no second pool appears.
  {
    files: ["apps/*/src/**/*.ts"],
    ignores: [
      // Imports only the type of the driver's handle.
      "**/services/budget/postgres-seed.ts",
      "**/*.test.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "postgres",
              message:
                "Use the shared DbClient from @sasha/db/client instead of the raw postgres driver.",
            },
            {
              name: "drizzle-orm/postgres-js",
              message:
                "Use the shared DbClient from @sasha/db/client. drizzle() is called only inside packages/db.",
            },
          ],
        },
      ],
    },
  },
];

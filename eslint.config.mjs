import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import {
  lintSuppressionProblem,
  suppressionRule,
} from "./tools/checks/boundaries-suppressions.mjs";

const documentedSuppressions = {
  meta: {
    schema: [],
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const message = lintSuppressionProblem(comment.value.trim());
          if (message) context.report({ loc: comment.loc, message });
        }
      },
    };
  },
};

export default defineConfig(
  {
    ignores: ["**/dist/**", "**/build/**", "**/coverage/**"],
  },
  {
    files: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: {
      reportUnusedDisableDirectives: "error",
      reportUnusedInlineConfigs: "error",
    },
    plugins: {
      platform: {
        rules: { "documented-suppressions": documentedSuppressions },
      },
    },
    rules: { [suppressionRule]: "error" },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": [
        "error",
        { ignoreVoid: false },
      ],
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-check": false,
          "ts-expect-error": { descriptionFormat: "^: \\S(?:.*\\S)?$" },
          "ts-ignore": true,
          "ts-nocheck": true,
        },
      ],
    },
  },
);

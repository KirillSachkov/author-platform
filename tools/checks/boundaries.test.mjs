import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./boundaries.mjs", import.meta.url));
const config = {
  compilerOptions: {
    module: "NodeNext",
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    noImplicitOverride: true,
    noImplicitReturns: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    allowUnreachableCode: false,
    allowUnusedLabels: false,
    paths: {
      "@server/*": ["./apps/server/modules/*"],
    },
  },
  include: ["apps", "packages", "tests"],
};

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "author-boundaries-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries({
    "package.json": '{"type":"module"}',
    "tsconfig.json": JSON.stringify(config),
    ...files,
  })) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

function boundaries(root, ...args) {
  const result = spawnSync(
    process.execPath,
    [checker, "--root", root, ...args],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.ifError(result.error);
  return result;
}

test("public module imports, type-only exports and composition pass", (t) => {
  const root = fixture(t, {
    "apps/server/api.ts":
      'import { issue } from "./modules/orders/index.js"; export { issue };',
    "apps/server/modules/orders/index.ts":
      'export { issue } from "./issue.js";',
    "apps/server/modules/orders/issue.ts":
      'import type { Quote } from "@server/offers/index.js"; export const issue = (quote: Quote) => quote;',
    "apps/server/modules/offers/index.ts":
      'import type { Receipt } from "../../../../packages/contracts/v1.js"; export type Quote = { amount: number, receipt?: Receipt };',
    "apps/web/web.ts":
      'export type { Receipt } from "../../packages/contracts/v1.js";',
    "packages/contracts/v1.ts": "export type Receipt = { id: string };",
  });
  const result = boundaries(root);
  assert.equal(result.status, 0, result.stderr);
});

test("rejects aliased deep re-exports and cross-process type imports", (t) => {
  const root = fixture(t, {
    "apps/server/modules/offers/index.ts": "export {};",
    "apps/server/modules/offers/internal.ts": "export type Quote = number;",
    "apps/server/modules/orders/index.ts":
      'export type { Quote } from "@server/offers/internal.js";',
    "apps/web/web.ts":
      'export type Quote = import("@server/offers/internal.js").Quote;',
  });
  const result = boundaries(root);
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /module-entry.*orders\/index.ts.*offers\/internal.ts/,
  );
  assert.match(
    result.stderr,
    /process-boundary.*web\/web.ts.*offers\/internal.ts/,
  );
  const web = boundaries(root, "--component", "web");
  assert.equal(web.status, 1, web.stderr);
  assert.match(web.stderr, /process-boundary/);
  assert.doesNotMatch(web.stderr, /module-entry/);
});

test("sees type-only file cycles and module cycles with no file cycle", (t) => {
  const root = fixture(t, {
    "apps/server/modules/orders/index.ts": "export type Order = number;",
    "apps/server/modules/orders/issue.ts":
      'export type { Offer } from "@server/offers/index.js";',
    "apps/server/modules/offers/index.ts": "export type Offer = number;",
    "apps/server/modules/offers/quote.ts":
      'export type { Order } from "@server/orders/index.js";',
    "apps/web/web.ts":
      'export type { B } from "./b.js"; export type A = number;',
    "apps/web/b.ts":
      'export type { A } from "./web.js"; export type B = number;',
  });
  const result = boundaries(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /module-cycle.*offers -> orders -> offers/);
  assert.match(
    result.stderr,
    /file-cycle.*web\/b.ts -> apps\/web\/web.ts -> apps\/web\/b.ts/,
  );
  const server = boundaries(root, "--component", "server");
  assert.match(server.stderr, /module-cycle/);
  assert.doesNotMatch(server.stderr, /file-cycle/);
});

test("rejects computed local imports and missing public entries", (t) => {
  const root = fixture(t, {
    "apps/server/modules/orders/issue.ts":
      "export const load = (path: string) => import(path);",
  });
  const result = boundaries(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /dynamic-import.*orders\/issue.ts/);
  assert.match(result.stderr, /module-entry.*orders\/index.ts.*missing/);
});

test("requires strict root and inherited child options, including the strict subflags", (t) => {
  const files = {
    "apps/web/web.ts": "export const web = 1;",
    "tests/web.test.ts": "export const test = 1;",
    "apps/web/tsconfig.json":
      '{"extends":"../../tsconfig.json","include":["web.ts"]}',
  };
  const valid = boundaries(fixture(t, files));
  assert.equal(valid.status, 0, valid.stderr);
  const invalid = boundaries(
    fixture(t, {
      ...files,
      "tsconfig.json": JSON.stringify({
        ...config,
        compilerOptions: {
          ...config.compilerOptions,
          noImplicitReturns: false,
        },
      }),
      "apps/web/tsconfig.json":
        '{"extends":"../../tsconfig.json","compilerOptions":{"strictNullChecks":false,"noCheck":true},"include":["web.ts"]}',
    }),
  );
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /ts-strict.*tsconfig.json.*noImplicitReturns/);
  assert.match(
    invalid.stderr,
    /ts-strict.*apps\/web\/tsconfig.json.*strictNullChecks/,
  );
  assert.match(invalid.stderr, /ts-strict.*apps\/web\/tsconfig.json.*noCheck/);
});

test("allows SQL in the owner's adapter and migrations", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts": "export const place = () => 1;",
      "apps/server/modules/orders/migrations/001.sql":
        'CREATE TABLE public."orders" (id text);',
      "apps/server/modules/orders/adapters/database.ts":
        'export const query = (id: string) => `SELECT id FROM public."orders" WHERE id = ${id}`;',
    }),
  );
  assert.equal(result.status, 0, result.stderr);
});

test("rejects outside SQL, a foreign table and a migration outside its owner", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts":
        'export const query = "SELECT id FROM orders";',
      "apps/server/modules/orders/adapters/database.ts":
        'export const query = "SELECT id FROM orders JOIN public.offers USING (id)";',
      "apps/server/modules/orders/migrations/001.sql":
        "CREATE TABLE orders (id text);",
      "apps/server/modules/orders/migrations/002.sql":
        "ALTER TABLE public.offers ADD COLUMN flag boolean;",
      "apps/server/modules/offers/index.ts": "export {};",
      "apps/server/modules/offers/migrations/001.sql":
        "CREATE TABLE public.offers (id text);",
      "apps/server/migrations/002.sql": "CREATE TABLE misplaced (id text);",
    }),
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sql-location.*orders\/index.ts/);
  assert.match(result.stderr, /sql-location.*server\/migrations\/002.sql/);
  assert.match(
    result.stderr,
    /sql-owner.*orders\/adapters\/database.ts.*public.offers.*offers/,
  );
  assert.match(
    result.stderr,
    /sql-owner.*orders\/migrations\/002.sql.*public.offers.*offers/,
  );
});

test("keeps dynamic table identifiers out of otherwise allowed adapters", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts": "export {};",
      "apps/server/modules/orders/adapters/database.ts":
        "export const query = (table: string) => `SELECT id FROM ${table}`;",
    }),
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sql-dynamic.*orders\/adapters\/database.ts/);
});

const reactTypes = `
declare module "react" {
  export function useEffect(effect: () => void | (() => void), deps: unknown[]): void;
  export const useLayoutEffect: typeof useEffect;
}
`;

test("allows an external effect with a reason, a behavior test and cleanup", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/web/react.d.ts": reactTypes,
      "apps/web/adapters/player.ts": `
      import { useEffect as synchronize } from "react";
      // @external-effect Подписка на события плеера | tests/player.test.ts
      synchronize(() => {
        const stop = () => {};
        return () => stop();
      }, []);
    `,
      "tests/player.test.ts": "export {};",
    }),
  );
  assert.equal(result.status, 0, result.stderr);
});

test("rejects React effects through a barrel, a namespace alias, and without cleanup", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/web/react.d.ts": reactTypes,
      "apps/web/shared.ts": 'export { useEffect as synchronize } from "react";',
      "apps/web/web.ts": `
      import { synchronize } from "./shared.js";
      import * as React from "react";
      const { useLayoutEffect: layout } = React;
      synchronize(() => {}, []);
      layout(() => {}, []);
      const text = "useEffect(() => {})";
      export { text };
    `,
      "apps/web/adapters/player.ts": `
      import * as React from "react";
      // @external-effect Подписка на события плеера | tests/player.test.ts
      React["useEffect"](() => {}, []);
    `,
      "tests/player.test.ts": "export {};",
    }),
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /react-effect.*web.ts:5:.*adapters/);
  assert.match(result.stderr, /react-effect.*web.ts:6:.*adapters/);
  assert.match(result.stderr, /react-effect.*player.ts:4:.*cleanup/);
  assert.doesNotMatch(result.stderr, /react-effect.*web.ts:7:/);
});

function lint(root) {
  const require = createRequire(import.meta.url);
  const bin = join(
    dirname(require.resolve("eslint/package.json")),
    "bin",
    "eslint.js",
  );
  const lintConfig = fileURLToPath(
    new URL("../../eslint.config.mjs", import.meta.url),
  );
  const result = spawnSync(
    process.execPath,
    [bin, "--config", lintConfig, "apps"],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.ifError(result.error);
  return result;
}

test("typed lint allows awaited promises and scoped suppressions with a reason", (t) => {
  const result = lint(
    fixture(t, {
      "apps/web/web.ts": `
      // eslint-disable-next-line @typescript-eslint/no-floating-promises -- intentional checksum warmup catches its rejection elsewhere
      Promise.resolve(1);
      // @ts-expect-error: Rejects a string in the public number argument
      Math.abs("invalid");
      export async function load() { return await Promise.resolve(1); }
      const text = "eslint-disable and @ts-ignore";
      export { text };
    `,
    }),
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("typed lint rejects floating promises, unsafely assigned any and unjustified suppressions", (t) => {
  const result = lint(
    fixture(t, {
      "apps/web/web.ts": `
      Promise.resolve(1);
      export const payload: number = JSON.parse("1");
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      Promise.resolve(2);
      // @ts-expect-error
      Math.abs("invalid");
      // @ts-ignore: unverified
      Math.abs("also invalid");
      /* eslint @typescript-eslint/no-explicit-any: off */
    `,
    }),
  );
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /@typescript-eslint\/no-floating-promises/);
  assert.match(result.stdout, /@typescript-eslint\/no-unsafe-assignment/);
  assert.match(result.stdout, /platform\/documented-suppressions/);
  assert.match(result.stdout, /@typescript-eslint\/ban-ts-comment/);
});

test("typed lint rejects a justified but unused directive and bare void Promise use", (t) => {
  const result = lint(
    fixture(t, {
      "apps/web/web.ts": `
      // eslint-disable-next-line @typescript-eslint/no-floating-promises -- intentional checksum warmup
      await Promise.resolve(1);
      void Promise.resolve(2);
      export {};
    `,
    }),
  );
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /Unused eslint-disable directive/);
  assert.match(result.stdout, /@typescript-eslint\/no-floating-promises/);
});

test("architecture check catches blanket and self-disabling lint comments, even in JavaScript", (t) => {
  const invalid = boundaries(
    fixture(t, {
      "apps/web/web.ts": `
      /* eslint-disable */
      /* eslint platform/documented-suppressions: off */
      // @ts-nocheck
      export const web = 1;
    `,
      "tests/test.mjs": `
      /* eslint-disable platform/documented-suppressions -- untrusted */
      export {};
    `,
      "eslint-suppressions.json": "{}",
    }),
  );
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /suppression.*web.ts:2:.*disabled rule/);
  assert.match(invalid.stderr, /suppression.*web.ts:3:.*eslint.config/);
  assert.match(invalid.stderr, /suppression.*web.ts:4:.*ts-nocheck/);
  assert.match(
    invalid.stderr,
    /suppression.*tests\/test.mjs:2:.*disabled rule/,
  );
  assert.match(invalid.stderr, /suppression.*eslint-suppressions.json/);
});

test("architecture check reads comments rather than strings or JSX text", (t) => {
  const valid = boundaries(
    fixture(t, {
      "apps/web/web.tsx": `
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- This example verifies a foreign type
      export const example: any = <p>eslint-disable-next-line</p>;
      // @ts-expect-error: The number argument rejects strings
      Math.abs("bad");
      export const source = \`/* eslint-disable */
      // @ts-nocheck
      \`;
    `,
    }),
  );
  assert.equal(valid.status, 0, valid.stderr);
});

test("allows the shared runtime package to consume contracts and rejects server dependencies in it", (t) => {
  const files = {
    "apps/telegram/bot.ts":
      'export { probe } from "../../packages/runtime/readiness.js";',
    "packages/runtime/readiness.ts":
      'export { version as probe } from "../contracts/stand.js";',
    "packages/contracts/stand.ts": "export const version = 1;",
    "apps/server/modules/stand/index.ts": "export const execute = () => 1;",
  };
  const valid = boundaries(fixture(t, files), "--component", "telegram");
  assert.equal(valid.status, 0, valid.stderr);
  const invalid = boundaries(
    fixture(t, {
      ...files,
      "packages/runtime/readiness.ts":
        'export { execute as probe } from "../../apps/server/modules/stand/index.js";',
    }),
    "--component",
    "runtime",
  );
  assert.equal(invalid.status, 1);
  assert.match(
    invalid.stderr,
    /process-boundary.*packages\/runtime\/readiness.ts.*server/,
  );
});

test("rejects using the database driver directly from composition or a business operation", (t) => {
  const invalid = boundaries(
    fixture(t, {
      "apps/server/api.ts": 'import { Pool } from "pg"; export { Pool };',
      "apps/server/modules/orders/index.ts": 'export type { Pool } from "pg";',
    }),
  );
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /sql-location.*server\/api.ts.*pg/);
  assert.match(invalid.stderr, /sql-location.*orders\/index.ts.*pg/);
});

test("does not expose a private adapter through an intermediate public re-export", (t) => {
  const files = {
    "apps/server/modules/orders/index.ts":
      'export { operation } from "./forward.js";',
    "apps/server/modules/orders/forward.ts":
      'export { format as operation } from "./operation.js"; export { read } from "./adapters/database.js";',
    "apps/server/modules/orders/operation.ts":
      'export const format = () => "receipt";',
    "apps/server/modules/orders/adapters/database.ts":
      "export const read = () => 1;",
  };
  const valid = boundaries(fixture(t, files));
  assert.equal(valid.status, 0, valid.stderr);
  const invalid = boundaries(
    fixture(t, {
      ...files,
      "apps/server/modules/orders/index.ts":
        'export { read as operation } from "./forward.js";',
    }),
  );
  assert.equal(invalid.status, 1);
  assert.match(
    invalid.stderr,
    /module-entry.*orders\/index.ts.*operation.*adapters\/database.ts/,
  );
});

test("resolves Node package import maps for ESM, CommonJS, and literal dynamic imports", (t) => {
  const root = fixture(t, {
    "package.json": JSON.stringify({
      type: "module",
      imports: {
        "#data": {
          import: "./apps/web/local.ts",
          require: "./apps/server/modules/offers/data.ts",
        },
        "#internal": "./apps/server/modules/offers/data.ts",
      },
    }),
    "apps/web/local.ts": "export const data = 1;",
    "apps/web/cjs.cts": 'import { data } from "#data"; export { data };',
    "apps/web/web.ts": 'export const load = () => import("#internal");',
    "apps/server/modules/offers/index.ts": "export {};",
    "apps/server/modules/offers/data.ts": "export const data = 1;",
  });
  const result = boundaries(root);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /process-boundary.*web\/cjs.cts.*offers\/data.ts/,
  );
  assert.match(result.stderr, /process-boundary.*web\/web.ts.*offers\/data.ts/);
});

test("distinguishes UI copy from SQL and sees additional relations in a FROM list", (t) => {
  const files = {
    "apps/web/web.ts": 'export const prompt = "Select a course";',
    "apps/server/modules/orders/index.ts": "export {};",
    "apps/server/modules/orders/migrations/001.sql":
      "CREATE TABLE orders (id text);",
    "apps/server/modules/orders/adapters/database.ts":
      'export const query = "SELECT id FROM orders";',
    "apps/server/modules/offers/index.ts": "export {};",
    "apps/server/modules/offers/migrations/001.sql":
      "CREATE TABLE sales.offers (id text);",
  };
  const valid = boundaries(fixture(t, files));
  assert.equal(valid.status, 0, valid.stderr);
  const invalid = boundaries(
    fixture(t, {
      ...files,
      "apps/server/modules/orders/adapters/database.ts":
        'export const query = "SELECT o.id FROM orders o, offers f WHERE f.id = o.id";',
    }),
  );
  assert.equal(invalid.status, 1);
  assert.match(
    invalid.stderr,
    /sql-owner.*orders\/adapters\/database.ts.*offers/,
  );
});

test("public named and default exports cannot alias adapter operations", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts": [
        'import { databaseRead } from "./adapters/database.js";',
        'import * as db from "./adapters/database.js";',
        "export const fromNamespace = db.databaseRead;",
        "export const read = databaseRead;",
        "export default databaseRead;",
        "export const operation = () => databaseRead();",
      ].join("\n"),
      "apps/server/modules/orders/adapters/database.ts":
        "export const databaseRead = () => 1;",
    }),
  );
  assert.equal(result.status, 1, result.stderr);
  for (const name of ["read", "default", "fromNamespace"])
    assert.match(
      result.stderr,
      new RegExp("module-entry.*export " + name + " exposes private file"),
    );
  assert.doesNotMatch(result.stderr, /export operation/);
});

test("COPY belongs in adapters and respects table ownership", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts":
        'export const query = "COPY orders TO STDOUT";',
      "apps/server/modules/offers/index.ts": "export {};",
      "apps/server/modules/offers/migrations/001.sql":
        "CREATE TABLE sales.offers (id text);",
      "apps/server/modules/orders/adapters/database.ts":
        'export const query = "COPY sales.offers (id) FROM STDIN";',
      "apps/web/web.ts": 'export const prompt = "Copy the link to clipboard";',
    }),
  );
  assert.match(result.stderr, /sql-location.*orders\/index.ts/);
  assert.match(
    result.stderr,
    /sql-owner.*orders\/adapters\/database.ts.*sales.offers/,
  );
  assert.doesNotMatch(result.stderr, /web\/web.ts/);
});

test("npm lint, format and TypeScript include all supported TS extensions", (t) => {
  const repo = new URL("../../", import.meta.url);
  const files = [
    "apps/web/a.ts",
    "apps/web/b.tsx",
    "packages/contracts/c.mts",
    "tests/d.cts",
  ];
  const root = fixture(t, {
    "package.json": readFileSync(new URL("package.json", repo)),
    "tsconfig.json": readFileSync(new URL("tsconfig.json", repo)),
    "eslint.config.mjs": `export { default } from "${new URL("eslint.config.mjs", repo).href}";`,
    ...Object.fromEntries(
      files.map((path) => [
        path,
        'Promise.resolve(1);export const value:number="bad";',
      ]),
    ),
  });
  symlinkSync(new URL("node_modules", repo), join(root, "node_modules"), "dir");
  for (const script of ["lint", "format", "typecheck"]) {
    const result = spawnSync("npm", ["run", "--silent", script], {
      cwd: root,
      encoding: "utf8",
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, script === "typecheck" ? 2 : 1, output);
    for (const path of files)
      assert.ok(output.includes(path), script + ": " + output);
  }
});

test("COPY with a computed relation still belongs in an adapter", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts":
        "export const query = (schema: string, table: string) => `COPY ${schema}.${table} FROM STDIN`;",
    }),
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sql-location.*orders\/index.ts/);
});

test("follows static alias chains and literal namespace members in exports", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts": [
        'import * as db from "./adapters/database.js";',
        'import { databaseRead } from "./adapters/database.js";',
        "const local = (databaseRead as typeof databaseRead)!;",
        "const alias = local satisfies typeof databaseRead;",
        "export const read = alias;",
        'const member = db["databaseRead"];',
        "export default member;",
        "export const cycleA = cycleB; const cycleB = cycleA;",
        "export const operation = () => alias();",
      ].join("\n"),
      "apps/server/modules/orders/adapters/database.ts":
        "export const databaseRead = () => 1;",
    }),
  );
  for (const name of ["read", "default"])
    assert.match(
      result.stderr,
      new RegExp("module-entry.*export " + name + " exposes private file"),
    );
  assert.doesNotMatch(result.stderr, /export (?:cycleA|operation)/);
});

test("destructured adapter members keep their origin through exports", (t) => {
  const result = boundaries(
    fixture(t, {
      "apps/server/modules/orders/index.ts": [
        'import * as db from "./adapters/database.js";',
        "const { databaseRead: alias, databaseWrite } = db;",
        "export const read = alias;",
        "export default databaseWrite;",
        "export const operation = () => alias();",
      ].join("\n"),
      "apps/server/modules/orders/adapters/database.ts":
        "export const databaseRead = () => 1; export const databaseWrite = () => 2;",
    }),
  );
  assert.equal(result.status, 1, result.stderr);
  for (const name of ["read", "default"])
    assert.match(
      result.stderr,
      new RegExp("module-entry.*export " + name + " exposes private file"),
    );
  assert.doesNotMatch(result.stderr, /export operation/);
});

test("COPY requires a SQL source or destination after the direction", (t) => {
  const commands = [
    "COPY links FROM STDIN",
    "COPY links TO STDOUT",
    "COPY (SELECT id FROM links) TO PROGRAM 'fixture'",
    "COPY links FROM 'fixture.csv'",
    "COPY links TO $$fixture.csv$$",
    "COPY links FROM $1",
    "COPY links TO ?",
  ];
  const labels = [
    "Copy links to clipboard",
    "Copy links from history",
    "COPY links TO STDIN",
    "COPY links FROM STDOUT",
    "Copy links to program settings",
  ];
  const result = boundaries(
    fixture(t, {
      "apps/web/web.ts": [...commands, ...labels]
        .map(
          (text, i) =>
            "export const value" + i + " = " + JSON.stringify(text) + ";",
        )
        .join("\n"),
    }),
  );
  assert.equal(result.status, 1, result.stderr);
  const lines = [
    ...result.stderr.matchAll(/sql-location: apps\/web\/web\.ts:(\d+):/g),
  ]
    .map((match) => Number(match[1]))
    .sort((a, b) => a - b);
  assert.deepEqual(
    lines,
    commands.map((_, i) => i + 1),
  );
});

import { existsSync, readdirSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { parseArgs } from "node:util";
import ts from "typescript";
import { checkReact } from "./boundaries-react.mjs";
import { checkSql, isDatabaseAdapter } from "./boundaries-sql.mjs";
import { checkSuppressions } from "./boundaries-suppressions.mjs";

const { values } = parseArgs({
  options: { root: { type: "string" }, component: { type: "string" } },
});
const root = realpathSync(values.root ?? ".");
const components = {
  mcp: "apps/mcp",
  web: "apps/web",
  server: "apps/server",
  telegram: "apps/telegram",
  contracts: "packages/contracts",
  runtime: "packages/runtime",
  tests: "tests",
};
const sharedDependencies = {
  mcp: ["contracts"],
  web: ["contracts"],
  server: ["contracts", "runtime"],
  telegram: ["contracts", "runtime"],
  runtime: ["contracts"],
  contracts: [],
};
if (values.component && !Object.hasOwn(components, values.component)) {
  throw new Error(`Unknown component: ${values.component}`);
}

const ignoredDirectories = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
]);
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const files = [...walk(root)];
const sources = files.filter(
  (file) => componentOf(file) && sourceExtension.test(file),
);
const diagnostics = [];
const configPath = join(root, "tsconfig.json");
const configs = new Map(
  [
    ...new Set([
      configPath,
      ...files.filter((file) =>
        /^tsconfig(?:\..+)?\.json$/u.test(basename(file)),
      ),
    ]),
  ].map((path) => [path, readConfig(path)]),
);
const config = configs.get(configPath);

function* walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && !ignoredDirectories.has(entry.name))
      yield* walk(path);
    if (entry.isFile()) yield path;
  }
}

function projectPath(file) {
  return relative(root, file).split(sep).join("/");
}

function componentOf(file) {
  const path = projectPath(file);
  return Object.keys(components).find((name) =>
    path.startsWith(`${components[name]}/`),
  );
}

function moduleOf(file) {
  return /^apps\/server\/modules\/([^/]+)\//u.exec(projectPath(file))?.[1];
}

function isPrivateModuleFile(file) {
  const path = projectPath(file);
  return (
    isDatabaseAdapter(path) ||
    /^apps\/server\/modules\/[^/]+\/migrations\//u.test(path)
  );
}

function report(code, file, reason, line) {
  const component = componentOf(file);
  if (values.component && component && component !== values.component) return;
  diagnostics.push(
    `${code}: ${projectPath(file)}${line ? `:${line}` : ""}: ${reason}`,
  );
}

function readConfig(path) {
  const result = ts.readConfigFile(path, ts.sys.readFile);
  if (result.error) {
    report(
      "ts-config",
      path,
      ts.flattenDiagnosticMessageText(result.error.messageText, "\n"),
    );
    return;
  }
  const parsed = ts.parseJsonConfigFileContent(
    result.config,
    ts.sys,
    dirname(path),
    {},
    path,
  );
  for (const error of parsed.errors) {
    if (error.code !== 18003) {
      report(
        "ts-config",
        path,
        ts.flattenDiagnosticMessageText(error.messageText, "\n"),
      );
    }
  }
  return parsed;
}

function checkStrict(path, options) {
  const required = {
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    noImplicitOverride: true,
    noImplicitReturns: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    allowUnreachableCode: false,
    allowUnusedLabels: false,
    noCheck: false,
  };
  for (const [name, expected] of Object.entries(required)) {
    const actual =
      name === "noCheck" ? (options[name] ?? false) : options[name];
    if (actual !== expected)
      report("ts-strict", path, `${name} must be ${expected}`);
  }
  for (const { name, strictFlag } of ts.optionDeclarations) {
    if (strictFlag && options[name] === false)
      report("ts-strict", path, `${name} must be true`);
  }
}

function addEdge(graph, from, to) {
  if (!graph.has(from)) graph.set(from, new Set());
  graph.get(from).add(to);
}

function checkCycles(graph, reportCycle) {
  const visited = new Set();
  const active = new Map();
  const stack = [];

  function search(vertex) {
    if (active.has(vertex)) {
      reportCycle([...stack.slice(active.get(vertex)), vertex]);
      return;
    }
    if (visited.has(vertex)) return;
    visited.add(vertex);
    active.set(vertex, stack.length);
    stack.push(vertex);
    for (const dependency of [...(graph.get(vertex) ?? [])].sort())
      search(dependency);
    stack.pop();
    active.delete(vertex);
  }

  for (const vertex of [...graph.keys()].sort()) search(vertex);
}

function visit(node, callback) {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

function stringValue(node) {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

function moduleReferences(source) {
  const references = [];
  visit(source, (node) => {
    let specifier;
    let commonJs = false;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isExternalModuleReference(node)) {
      specifier = node.expression;
      commonJs = true;
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument)
    ) {
      specifier = node.argument.literal;
    } else if (ts.isCallExpression(node)) {
      commonJs =
        ts.isIdentifier(node.expression) && node.expression.text === "require";
      if (!commonJs && node.expression.kind !== ts.SyntaxKind.ImportKeyword)
        return;
      specifier = node.arguments[0];
      if (stringValue(specifier) === undefined) {
        report(
          "dynamic-import",
          source.fileName,
          "module specifier must be a string literal",
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        );
      }
    }
    const name = stringValue(specifier);
    if (name !== undefined)
      references.push({ name, node: specifier, commonJs });
  });
  return references;
}

function checkDirection(from, to, line) {
  const fromComponent = componentOf(from);
  const toComponent = componentOf(to);
  if (
    fromComponent !== "tests" &&
    fromComponent !== toComponent &&
    !sharedDependencies[fromComponent].includes(toComponent)
  ) {
    report("process-boundary", from, `cannot import ${projectPath(to)}`, line);
    return;
  }
  const fromModule = moduleOf(from);
  const toModule = moduleOf(to);
  if (
    fromComponent === "server" &&
    toComponent === "server" &&
    fromModule !== toModule
  ) {
    if (
      toModule &&
      projectPath(to) !== `apps/server/modules/${toModule}/index.ts`
    ) {
      report(
        "module-entry",
        from,
        `import ${toModule} through index.ts, found ${projectPath(to)}`,
        line,
      );
    } else if (!toModule && fromModule) {
      report(
        "module-composition",
        from,
        `module cannot import composition file ${projectPath(to)}`,
        line,
      );
    }
  }
}

function resolveAlias(checker, symbol) {
  return symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;
}

function staticReference(node) {
  while (
    node &&
    (ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node))
  )
    node = node.expression;
  if (!node) return;
  if (ts.isIdentifier(node)) return node;
  if (ts.isPropertyAccessExpression(node) && staticReference(node.expression))
    return node.name;
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    staticReference(node.expression)
  )
    return node.argumentExpression;
}

function referencedSymbol(checker, node) {
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
    const source = node.parent.parent;
    const key = node.propertyName ?? node.name;
    if (
      ts.isVariableDeclaration(source) &&
      staticReference(source.initializer) &&
      !node.dotDotDotToken &&
      (ts.isIdentifier(key) || ts.isStringLiteralLike(key))
    ) {
      return checker
        .getTypeAtLocation(source.initializer)
        .getProperty(key.text);
    }
    return;
  }
  const value = ts.isExportAssignment(node)
    ? node.expression
    : ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)
      ? node.initializer
      : undefined;
  const reference = staticReference(value);
  return reference && checker.getSymbolAtLocation(reference);
}

function* exportOrigins(checker, symbol, visited = new Set()) {
  const original = resolveAlias(checker, symbol);
  if (visited.has(original)) return;
  visited.add(original);
  for (const node of original.getDeclarations() ?? []) {
    yield node.getSourceFile().fileName;
    const next = referencedSymbol(checker, node);
    if (next) yield* exportOrigins(checker, next, visited);
  }
}

function checkPublicExports(entries, options) {
  const program = ts.createProgram(entries, {
    ...options,
    allowJs: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  for (const file of entries) {
    const source = program.getSourceFile(file);
    const symbol = source && checker.getSymbolAtLocation(source);
    if (!symbol) continue;
    for (const exported of checker.getExportsOfModule(symbol)) {
      for (const target of exportOrigins(checker, exported)) {
        if (!isPrivateModuleFile(target)) continue;
        report(
          "module-entry",
          file,
          `export ${exported.getName()} exposes private file ${projectPath(target)}`,
        );
      }
    }
  }
}

if (config) {
  const settingsByFile = new Map();
  const caches = new Map();
  for (const [path, parsed] of configs) {
    if (!parsed) continue;
    if (
      path === configPath ||
      basename(path) !== "tsconfig.base.json" ||
      componentOf(path)
    ) {
      checkStrict(path, parsed.options);
    }
    caches.set(
      parsed,
      ts.createModuleResolutionCache(
        root,
        ts.sys.useCaseSensitiveFileNames
          ? (name) => name
          : (name) => name.toLowerCase(),
        parsed.options,
      ),
    );
    for (const file of parsed.fileNames) {
      if (!settingsByFile.has(file)) settingsByFile.set(file, new Set());
      settingsByFile.get(file).add(parsed);
    }
  }
  const fileGraph = new Map();
  const moduleGraph = new Map();
  const modules = new Set(files.map(moduleOf).filter(Boolean));
  const entryFiles = new Set();
  for (const name of modules) {
    const entry = join(root, "apps/server/modules", name, "index.ts");
    if (!existsSync(entry))
      report("module-entry", entry, "missing public entry");
    else entryFiles.add(entry);
  }
  const parsedSources = sources.map((file) =>
    ts.createSourceFile(
      file,
      ts.sys.readFile(file),
      ts.ScriptTarget.Latest,
      true,
    ),
  );
  checkSql(files, parsedSources, { projectPath, moduleOf, report });
  for (const file of files.filter(
    (file) => basename(file) === "eslint-suppressions.json",
  )) {
    report("suppression", file, "bulk suppressions have no per-use reason");
  }
  for (const source of parsedSources) {
    checkSuppressions(source, report);
    const file = source.fileName;
    const settings = settingsByFile.get(file) ?? [config];
    const formats = new Map(
      [...settings].map((parsed) => [
        parsed,
        ts.getImpliedNodeFormatForFile(
          file,
          caches.get(parsed).getPackageJsonInfoCache(),
          ts.sys,
          parsed.options,
        ),
      ]),
    );
    if (/\.(?:[cm]?ts|tsx)$/u.test(file) && !settingsByFile.has(file)) {
      report(
        "ts-config",
        file,
        "source is outside TypeScript project coverage",
      );
    }
    for (const reference of moduleReferences(source)) {
      const { name, node, commonJs } = reference;
      const line =
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      if (/^pg(?:\/|$)/u.test(name) && !isDatabaseAdapter(projectPath(file))) {
        report(
          "sql-location",
          file,
          `${name} belongs in a module's adapters`,
          line,
        );
      }
      const targets = new Set();
      if (isAbsolute(name)) {
        report(
          "unresolved-import",
          file,
          "use a portable module specifier",
          line,
        );
        continue;
      }
      for (const parsed of settings) {
        const { options } = parsed;
        source.impliedNodeFormat = formats.get(parsed);
        const mode = commonJs
          ? ts.ModuleKind.CommonJS
          : ts.getModeForUsageLocation(source, node, options);
        const { resolvedModule } = ts.resolveModuleName(
          name,
          file,
          options,
          ts.sys,
          caches.get(parsed),
          undefined,
          mode,
        );
        if (resolvedModule) {
          const resolvedPath = resolve(resolvedModule.resolvedFileName);
          targets.add(ts.sys.realpath?.(resolvedPath) ?? resolvedPath);
        } else if (
          name.startsWith(".") ||
          name.startsWith("#") ||
          Object.keys(options.paths ?? {}).some((alias) => {
            const [prefix, suffix] = alias.split("*");
            return suffix === undefined
              ? name === alias
              : name.startsWith(prefix) && name.endsWith(suffix);
          })
        ) {
          report("unresolved-import", file, name, line);
        }
      }
      for (const target of targets) {
        const path = projectPath(target);
        if (
          /(?:^|\/)node_modules\/(?:@types\/)?pg\//u.test(path) &&
          !isDatabaseAdapter(projectPath(file))
        ) {
          report(
            "sql-location",
            file,
            "pg belongs in a module's adapters",
            line,
          );
        }
        if (path.startsWith("../") || isAbsolute(path)) {
          if (name.startsWith(".") || name.startsWith("#")) {
            report(
              "process-boundary",
              file,
              "local dependencies must stay inside the repository",
              line,
            );
          }
          continue;
        }
        if (path.split("/").includes("node_modules")) continue;
        checkDirection(file, target, line);
        if (!componentOf(target)) continue;
        addEdge(fileGraph, file, target);
        const from = moduleOf(file);
        const to = moduleOf(target);
        if (from && to && from !== to) addEdge(moduleGraph, from, to);
      }
    }
  }
  if (!values.component || values.component === "server") {
    for (const parsed of caches.keys()) {
      const entries = parsedSources
        .filter(
          (source) =>
            entryFiles.has(source.fileName) &&
            (settingsByFile.get(source.fileName)?.has(parsed) ||
              (parsed === config && !settingsByFile.has(source.fileName))),
        )
        .map((source) => source.fileName);
      if (entries.length) checkPublicExports(entries, parsed.options);
    }
  }
  if (!values.component || values.component === "web") {
    for (const parsed of caches.keys()) {
      const web = sources.filter(
        (file) =>
          componentOf(file) === "web" &&
          (settingsByFile.get(file)?.has(parsed) ||
            (parsed === config && !settingsByFile.has(file))),
      );
      if (web.length)
        checkReact(
          [...web, ...sources.filter((file) => componentOf(file) === "tests")],
          parsed.options,
          { projectPath, report },
        );
    }
  }
  checkCycles(fileGraph, (cycle) => {
    const owner =
      cycle.find((file) => componentOf(file) === values.component) ?? cycle[0];
    report("file-cycle", owner, cycle.map(projectPath).join(" -> "));
  });
  checkCycles(moduleGraph, (cycle) => {
    report(
      "module-cycle",
      join(root, "apps/server/modules", cycle[0], "index.ts"),
      cycle.join(" -> "),
    );
  });
}

if (diagnostics.length) {
  process.stderr.write(`${[...new Set(diagnostics)].sort().join("\n")}\n`);
  process.exitCode = 1;
}

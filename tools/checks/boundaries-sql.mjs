import { readFileSync } from "node:fs";
import ts from "typescript";

const sqlStatement =
  /^\s*(?:select\s+(?:[\d*?('+-]|[\w.]+\s*\(|[\s\S]*\b(?:from|where|as|union)\b)|with\b[\s\S]*\b(?:select|insert|update|delete)\b|insert\s+into\b|update\b[\s\S]*\bset\b|delete\s+from\b|merge\s+into\b|(?:create|alter|drop|truncate)\s+(?:table|schema|index|view|type|sequence)\b|(?:begin|commit|rollback)\s*;?$|(?:grant|revoke)\b[\s\S]*\bon\b)/iu;
const identifier = String.raw`(?:"(?:[^"]|"")+"|[a-z_][\w$]*)`;
const relation = String.raw`(${identifier}(?:\s*\.\s*${identifier})?|\?)`;
// Template substitutions appear as question marks in the structural SQL.
const copyIdentifier = String.raw`(?:${identifier}|[\w$?]*\?[\w$?]*)`;
const copyTable = String.raw`${copyIdentifier}(?:\s*\.\s*${copyIdentifier})*(?:\s*\([^)]*\))?`;
const copyFile = String.raw`(?:program\s+)?(?:e?''|\?|\$[1-9]\d*\b)`;
const copyFrom = String.raw`from\s+(?:stdin\b|${copyFile})`;
const copyTo = String.raw`to\s+(?:stdout\b|${copyFile})`;
const copyStatement = new RegExp(
  String.raw`^\s*copy\b\s*(?:${copyTable}\s+(?:${copyFrom}|${copyTo})|\([\s\S]+\)\s+${copyTo})`,
  "iu",
);
const declaration = new RegExp(
  String.raw`\bcreate\s+(?:(?:unlogged|temporary|temp)\s+)?table\s+(?:if\s+not\s+exists\s+)?${relation}`,
  "giu",
);
const tableReference = new RegExp(
  String.raw`(?:\b(?:from|join|into|references|using|copy|table)\s+|\bupdate\s+(?!set\b)|\b(?:truncate)\s+|\bcreate\s+(?:unique\s+)?index\b[^;]*?\bon\s+)(?:(?:only|lateral|if\s+(?:not\s+)?exists|table)\s+)*${relation}`,
  "giu",
);
const fromList = new RegExp(
  String.raw`\bfrom\s+${relation}(?:\s+(?:as\s+)?${identifier})?((?:\s*,\s*${relation}(?:\s+(?:as\s+)?${identifier})?)+)`,
  "giu",
);
const listReference = new RegExp(String.raw`,\s*${relation}`, "giu");
const sqlTrivia =
  /--[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|'(?:[^']|'')*'|\$(?<tag>[a-z_]\w*|)\$[\s\S]*?\$\k<tag>\$/giu;

export function isDatabaseAdapter(path) {
  return /^apps\/server\/modules\/[^/]+\/adapters\//u.test(path);
}

function structuralSql(text) {
  return text.replace(sqlTrivia, (token) => {
    if (token.startsWith('"')) return token;
    if (token.startsWith("'") || token.startsWith("$")) return "''";
    return " ";
  });
}

function relationParts(name) {
  return (name.match(new RegExp(identifier, "giu")) ?? []).map((part) =>
    part.startsWith('"')
      ? part.slice(1, -1).replaceAll('""', '"')
      : part.toLowerCase(),
  );
}

function sqlText(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return (
      node.head.text +
      node.templateSpans.map((span) => "?" + span.literal.text).join("")
    );
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = sqlText(node.left);
    if (left !== undefined) return left + (sqlText(node.right) ?? "?");
  }
}

function visit(node, callback) {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

export function checkSql(files, sources, { projectPath, moduleOf, report }) {
  const migrations = files.filter((file) => file.endsWith(".sql"));
  const owners = new Map();
  const ownersByTable = new Map();
  for (const file of migrations) {
    if (
      !/^apps\/server\/modules\/[^/]+\/migrations\//u.test(projectPath(file))
    ) {
      report(
        "sql-location",
        file,
        "SQL migrations belong in a module's migrations directory",
      );
      continue;
    }
    const owner = moduleOf(file);
    for (const [, table] of structuralSql(readFileSync(file, "utf8")).matchAll(
      declaration,
    )) {
      if (table === "?") continue;
      const parts = relationParts(table);
      const [schema, name] = parts.length === 1 ? ["public", ...parts] : parts;
      const key = `${schema}.${name}`;
      if (owners.has(key) && owners.get(key) !== owner) {
        report(
          "sql-owner",
          file,
          `${table} is also declared by ${owners.get(key)}`,
        );
      } else {
        owners.set(key, owner);
        if (!ownersByTable.has(name)) ownersByTable.set(name, new Set());
        ownersByTable.get(name).add(owner);
      }
    }
  }

  function checkRelations(file, text, line) {
    const sql = structuralSql(text);
    const tables = [...sql.matchAll(tableReference)].map((match) => match[1]);
    for (const [, , rest] of sql.matchAll(fromList)) {
      for (const [, table] of rest.matchAll(listReference)) tables.push(table);
    }
    for (const table of tables) {
      if (table === "?") {
        report("sql-dynamic", file, "table identifier must be static", line);
        continue;
      }
      const parts = relationParts(table);
      if (parts.length === 1) {
        const candidates = ownersByTable.get(parts[0]) ?? new Set();
        if (candidates.size > 1) {
          report(
            "sql-owner",
            file,
            `qualify ambiguous table ${table} with its schema`,
            line,
          );
        } else {
          const [owner] = candidates;
          if (owner && owner !== moduleOf(file))
            report("sql-owner", file, `${table} is owned by ${owner}`, line);
        }
      } else {
        const owner = owners.get(parts.join("."));
        if (owner && owner !== moduleOf(file))
          report("sql-owner", file, `${table} is owned by ${owner}`, line);
      }
    }
  }

  for (const file of migrations)
    checkRelations(file, readFileSync(file, "utf8"));
  for (const source of sources) {
    const file = source.fileName;
    const adapter = isDatabaseAdapter(projectPath(file));
    visit(source, (node) => {
      const text = sqlText(node);
      if (text === undefined) return;
      const sql = structuralSql(text);
      if (!sqlStatement.test(sql) && !copyStatement.test(sql)) return;
      const line =
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      if (!adapter) {
        report(
          "sql-location",
          file,
          "raw SQL belongs in a module's adapters",
          line,
        );
      } else {
        checkRelations(file, text, line);
      }
    });
  }
}

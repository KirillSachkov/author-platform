import ts from "typescript";

const effects = new Set(["useEffect", "useInsertionEffect", "useLayoutEffect"]);

function visit(node, callback) {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

function nameOf(node) {
  if (node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)))
    return node.text;
}

function fromReact(declaration) {
  for (let node = declaration; node; node = node.parent) {
    if (ts.isModuleDeclaration(node) && node.name.text === "react") return true;
    if (ts.isImportDeclaration(node))
      return nameOf(node.moduleSpecifier) === "react";
  }
  return /(?:^|[\\/])node_modules[\\/](?:@types[\\/])?react[\\/]/u.test(
    declaration.getSourceFile().fileName,
  );
}

function unwrap(node) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

function returnsCleanup(callback, checker) {
  if (!callback) return false;
  callback = unwrap(callback);
  if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))
    return false;
  const signature = checker.getSignatureFromDeclaration(callback);
  if (!signature) return false;
  const result = checker.getReturnTypeOfSignature(signature);
  return (result.isUnion() ? result.types : [result]).every(
    (type) => type.getCallSignatures().length > 0,
  );
}

function effectEvidence(call, source) {
  let statement = call;
  while (statement.parent && !ts.isStatement(statement))
    statement = statement.parent;
  for (const comment of ts.getLeadingCommentRanges(
    source.text,
    statement.pos,
  ) ?? []) {
    const text = source.text.slice(comment.pos, comment.end);
    const evidence =
      /^(?:\/\/|\/\*\*?)\s*@external-effect\s+([^|\r\n]+)\|\s*([\w./-]+)\s*(?:\*\/)?$/u.exec(
        text,
      );
    if (evidence?.[1].trim()) return evidence[2];
  }
}

export function checkReact(files, options, { projectPath, report }) {
  if (!files.length) return;
  const program = ts.createProgram(files, {
    ...options,
    allowJs: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  const projectFiles = new Set(program.getRootFileNames().map(projectPath));

  function reactNamespace(node, visited) {
    node = unwrap(node);
    if (
      ts.isCallExpression(node) &&
      nameOf(node.expression) === "require" &&
      nameOf(node.arguments[0]) === "react"
    ) {
      return true;
    }
    const typeSymbol = checker.getTypeAtLocation(node).getSymbol();
    if (typeSymbol?.getDeclarations()?.some(fromReact)) return true;
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol || visited.has(symbol)) return false;
    visited.add(symbol);
    return symbol.getDeclarations()?.some((declaration) => {
      if (ts.isNamespaceImport(declaration) || ts.isImportClause(declaration))
        return fromReact(declaration);
      return (
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer &&
        reactNamespace(declaration.initializer, visited)
      );
    });
  }

  function isEffect(node, visited = new Set()) {
    node = unwrap(node);
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const property = ts.isPropertyAccessExpression(node)
        ? node.name
        : node.argumentExpression;
      return (
        effects.has(nameOf(property)) &&
        reactNamespace(node.expression, new Set())
      );
    }
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol || visited.has(symbol)) return false;
    visited.add(symbol);
    if (symbol.flags & ts.SymbolFlags.Alias) {
      const original = checker.getAliasedSymbol(symbol);
      if (
        effects.has(original.getName()) &&
        original.getDeclarations()?.some(fromReact)
      )
        return true;
    }
    return symbol.getDeclarations()?.some((declaration) => {
      if (ts.isImportSpecifier(declaration)) {
        return (
          effects.has(nameOf(declaration.propertyName ?? declaration.name)) &&
          fromReact(declaration)
        );
      }
      if (
        ts.isBindingElement(declaration) &&
        ts.isVariableDeclaration(declaration.parent.parent)
      ) {
        const { initializer } = declaration.parent.parent;
        return (
          initializer &&
          effects.has(nameOf(declaration.propertyName ?? declaration.name)) &&
          reactNamespace(initializer, new Set())
        );
      }
      return (
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer &&
        isEffect(declaration.initializer, visited)
      );
    });
  }

  const paths = {
    test: /^tests\/.*\.test\.[cm]?[jt]sx?$/u,
    adapter: /^apps\/web\/adapters\//u,
  };
  for (const file of files) {
    const path = projectPath(file);
    if (!path.startsWith("apps/web/")) continue;
    const source = program.getSourceFile(file);
    visit(source, (node) => {
      if (!ts.isCallExpression(node) || !isEffect(node.expression)) return;
      const line =
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      if (!paths.adapter.test(path)) {
        report(
          "react-effect",
          file,
          "external effects belong in apps/web/adapters",
          line,
        );
        return;
      }
      const test = effectEvidence(node, source);
      if (!test || !paths.test.test(test) || !projectFiles.has(test)) {
        report(
          "react-effect",
          file,
          "add @external-effect with a reason and an existing tests/*.test.ts path",
          line,
        );
      }
      if (!returnsCleanup(node.arguments[0], checker)) {
        report(
          "react-effect",
          file,
          "inline effect callback must return a cleanup function",
          line,
        );
      }
    });
  }
}

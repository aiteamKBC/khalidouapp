import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const normalized = (value) => value.split(path.sep).join("/");
const outer = /^(api|components|routes|hooks|contexts|providers)\//;
const queryFile = /(^|\/)queries\//;
const modelFile = /(^|\/)model\//;
const featureComponent = /^features\/[^/]+\/components\//;

function filesIn(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(folder, entry.name);
    return entry.isDirectory() ? filesIn(child) : /\.tsx?$/.test(entry.name) ? [child] : [];
  });
}

function dependencies(source) {
  const result = [];
  const add = (node, specifier, typeOnly = false) => {
    if (specifier && ts.isStringLiteralLike(specifier))
      result.push({
        name: specifier.text,
        typeOnly,
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      });
  };
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const names = clause?.namedBindings;
      const typeOnly =
        !!clause?.isTypeOnly ||
        (!clause?.name &&
          names &&
          ts.isNamedImports(names) &&
          names.elements.length > 0 &&
          names.elements.every((item) => item.isTypeOnly));
      add(node, node.moduleSpecifier, !!typeOnly);
    } else if (ts.isExportDeclaration(node)) add(node, node.moduleSpecifier, node.isTypeOnly);
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      add(node, node.argument.literal, true);
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      if (node.arguments.length && ts.isStringLiteralLike(node.arguments[0]))
        add(node, node.arguments[0]);
      else
        result.push({
          name: "<dynamic-import>",
          typeOnly: false,
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return result;
}

export function frontendViolations(src, sourceFiles) {
  const violations = new Set();
  const inputs =
    sourceFiles ??
    new Map(
      filesIn(src).map((file) => [
        normalized(path.relative(src, file)),
        fs.readFileSync(file, "utf8"),
      ]),
    );
  const records = new Map(
    [...inputs].map(([name, contents]) => {
      const source = ts.createSourceFile(
        name,
        contents,
        ts.ScriptTarget.Latest,
        true,
        name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );
      return [name, { source, imports: dependencies(source) }];
    }),
  );
  function resolve(from, name) {
    const base = name.startsWith("@/")
      ? name.slice(2)
      : name.startsWith(".")
        ? path.posix.normalize(path.posix.join(path.posix.dirname(from), name))
        : null;
    if (base === null) return null;
    return (
      [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
        (candidate) => records.has(candidate),
      ) ?? base
    );
  }
  function fail(file, dependency, reason) {
    violations.add(`${file}:${dependency.line}: ${reason}: ${dependency.name}`);
  }
  const pure = new Set();
  function visitPure(file) {
    if (pure.has(file) || !records.has(file)) return;
    pure.add(file);
    const record = records.get(file);
    for (const dependency of record.imports) {
      const target = resolve(file, dependency.name);
      if (
        target === null ||
        !records.has(target) ||
        outer.test(target) ||
        queryFile.test(target) ||
        featureComponent.test(target)
      ) {
        fail(file, dependency, "pure model must not depend on transport, UI or a framework");
      } else visitPure(target);
    }
    function visit(node) {
      if (
        (ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          ["fetch", "eval"].includes(node.expression.text)) ||
        (ts.isNewExpression(node) &&
          ts.isIdentifier(node.expression) &&
          ["XMLHttpRequest", "WebSocket"].includes(node.expression.text)) ||
        (ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          ["window", "document", "localStorage", "sessionStorage"].includes(node.expression.text))
      ) {
        fail(
          file,
          {
            line: record.source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
            name: node.expression.getText(record.source),
          },
          "pure model must not perform browser or network I/O",
        );
      }
      ts.forEachChild(node, visit);
    }
    visit(record.source);
  }
  for (const [file, record] of records) {
    if (modelFile.test(file) || file.startsWith("types/") || file.startsWith("domain/"))
      visitPure(file);
    for (const dependency of record.imports) {
      const target = resolve(file, dependency.name) ?? dependency.name;
      if (
        file.startsWith("api/") &&
        (/^(components|routes|hooks|contexts|providers)\//.test(target) ||
          queryFile.test(target) ||
          featureComponent.test(target) ||
          /^(react|@tanstack\/react-)/.test(target))
      )
        fail(file, dependency, "API adapter must not depend on presentation");
      if (
        queryFile.test(file) &&
        (/^(components|routes)\//.test(target) || featureComponent.test(target))
      )
        fail(file, dependency, "query adapter must not depend on presentation");
      if (
        featureComponent.test(file) &&
        !dependency.typeOnly &&
        (target.startsWith("api/") || target.startsWith("@tanstack/react-query"))
      )
        fail(file, dependency, "feature component must use its query/action adapter");
    }
  }
  return [...violations].sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = frontendViolations(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src"),
  );
  if (violations.length) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
  } else console.log("Frontend architecture boundaries passed.");
}

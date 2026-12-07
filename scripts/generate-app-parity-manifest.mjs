#!/usr/bin/env node
// Author: Grok
/** Source-only inspection: this script never executes app modules or opens a database. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import ts from "typescript";

const args = process.argv.slice(2);
const appFlag = args.indexOf("--app");
if (appFlag < 0 || !args[appFlag + 1]) {
  throw new Error(
    "Usage: node scripts/generate-app-parity-manifest.mjs --app <pinned-app-checkout> [--verify]"
  );
}
const app = fs.realpathSync(args[appFlag + 1]);
const project = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  ".."
);
const modules = new Map();
const capabilities = [];
const unsupported = [];
function moduleFor(filename) {
  const full = path.resolve(filename);
  if (!full.startsWith(app + path.sep))
    throw new Error("Source file escaped app checkout");
  if (modules.has(full)) return modules.get(full);
  const text = fs.readFileSync(full, "utf8");
  const ast = ts.createSourceFile(
    full,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const imports = new Map();
  const declarations = new Map();
  for (const node of ast.statements) {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const specifier = node.moduleSpecifier.text;
      const bindings = node.importClause?.namedBindings;
      if (
        specifier.startsWith(".") &&
        bindings &&
        ts.isNamedImports(bindings)
      ) {
        for (const binding of bindings.elements)
          imports.set(binding.name.text, {
            file: path.resolve(path.dirname(full), specifier + ".ts"),
            name: binding.propertyName?.text ?? binding.name.text,
          });
      }
    }
    if (ts.isVariableStatement(node))
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer)
          declarations.set(declaration.name.text, declaration.initializer);
      }
  }
  const info = { full, text, ast, imports, declarations };
  modules.set(full, info);
  return info;
}
function chain(node) {
  if (ts.isCallExpression(node)) return chain(node.expression);
  if (ts.isPropertyAccessExpression(node))
    return [...chain(node.expression), node.name.text];
  return ts.isIdentifier(node) ? [node.text] : [];
}
function unwrapRouterObject(expression) {
  const unwrapped =
    ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression)
      ? unwrapRouterObject(expression.expression)
      : expression;
  if (ts.isObjectLiteralExpression(unwrapped)) return unwrapped;
  if (
    ts.isCallExpression(unwrapped) &&
    unwrapped.arguments[0] &&
    ts.isObjectLiteralExpression(unwrapped.arguments[0])
  ) {
    return unwrapped.arguments[0];
  }
  return null;
}
function inspectRouter(info, expression, prefix, stack = new Set()) {
  if (ts.isIdentifier(expression)) {
    const marker = info.full + ":" + expression.text;
    if (stack.has(marker)) throw new Error("Cyclic router reference");
    const nextStack = new Set([...stack, marker]);
    const local = info.declarations.get(expression.text);
    if (local) return inspectRouter(info, local, prefix, nextStack);
    const imported = info.imports.get(expression.text);
    if (imported)
      return inspectRouter(
        moduleFor(imported.file),
        ts.factory.createIdentifier(imported.name),
        prefix,
        nextStack
      );
    unsupported.push(
      prefix + ": unresolved router identifier " + expression.text
    );
    return;
  }
  const objectLiteral = unwrapRouterObject(expression);
  if (!objectLiteral) {
    unsupported.push(prefix + ": nonliteral router");
    return;
  }
  for (const property of objectLiteral.properties) {
    if (ts.isSpreadAssignment(property)) {
      inspectRouter(info, property.expression, prefix, stack);
      continue;
    }
    if (!ts.isPropertyAssignment(property)) {
      unsupported.push(prefix + ": unsupported router property");
      continue;
    }
    const name =
      ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
        ? property.name.text
        : null;
    if (!name) {
      unsupported.push(prefix + ": computed router property");
      continue;
    }
    const route = prefix ? prefix + "." + name : name;
    const parts = chain(property.initializer);
    const kind = parts.at(-1);
    if (["query", "mutation", "subscription"].includes(kind)) {
      const line =
        info.ast.getLineAndCharacterOfPosition(property.getStart(info.ast))
          .line + 1;
      const canonicalText = property.initializer
        .getText(info.ast)
        .replace(/\s+/g, " ")
        .trim();
      capabilities.push({
        id: "trpc:" + route,
        transport: "trpc",
        path: route,
        kind,
        procedure: parts[0] ?? "unknown",
        source: path.relative(app, info.full).split(path.sep).join("/"),
        line,
        declarationSha256: crypto
          .createHash("sha256")
          .update(canonicalText)
          .digest("hex"),
      });
    } else inspectRouter(info, property.initializer, route, stack);
  }
}
const root = moduleFor(path.join(app, "server/routers.ts"));
inspectRouter(root, ts.factory.createIdentifier("appRouter"), "");
// Routes may be declared as a const object in another module and referenced as
// EMAIL_AUTH_ROUTES.status. Resolve those properties too: a scanner that only
// understands bare literals silently under-reports the inventory, which reads as
// "covered" when the route is actually unclassified.
const constants = new Map();
const emailContract = moduleFor(
  path.join(app, "shared/email-auth-contract.ts")
);
// `as const` wraps the literal, so unwrap before reading its properties.
function unwrapExpression(node) {
  return ts.isAsExpression(node) || ts.isParenthesizedExpression(node)
    ? unwrapExpression(node.expression)
    : node;
}
for (const [name, declaration] of emailContract.declarations) {
  const expression = unwrapExpression(declaration);
  if (!ts.isObjectLiteralExpression(expression)) continue;
  for (const property of expression.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      (ts.isStringLiteral(property.name) || ts.isIdentifier(property.name)) &&
      ts.isStringLiteral(property.initializer)
    ) {
      constants.set(
        `${name}.${property.name.getText(emailContract.ast)}`,
        property.initializer.text
      );
    }
  }
}
function literal(node, info) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;
  if (ts.isIdentifier(node)) {
    const local = info?.declarations.get(node.text);
    if (local) {
      const unwrapped = unwrapExpression(local);
      if (
        ts.isStringLiteral(unwrapped) ||
        ts.isNoSubstitutionTemplateLiteral(unwrapped)
      ) {
        return unwrapped.text;
      }
    }
    const imported = info?.imports.get(node.text);
    if (imported && fs.existsSync(imported.file)) {
      const importedModule = moduleFor(imported.file);
      const importedDecl = importedModule.declarations.get(imported.name);
      if (importedDecl) return literal(importedDecl, importedModule);
    }
    return constants.get(node.text);
  }
  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ts.isIdentifier(node.name)
  ) {
    return constants.get(`${node.expression.text}.${node.name.text}`);
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = literal(node.left, info),
      right = literal(node.right, info);
    return left !== undefined && right !== undefined ? left + right : undefined;
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const span of node.templateSpans) {
      const value = literal(span.expression, info);
      if (value === undefined) return;
      text += value + span.literal.text;
    }
    return text;
  }
}
// A route can be registered inside `for (const [route, ...] of [[...], [...]] as const)`.
// Expand those bindings so the inventory cannot silently omit a live route.
function loopRouteBindings(info) {
  const bindings = new Map();
  const visit = node => {
    if (
      ts.isForOfStatement(node) &&
      ts.isVariableDeclarationList(node.initializer) &&
      node.initializer.declarations.length === 1
    ) {
      const declaration = node.initializer.declarations[0];
      const pattern = declaration.name;
      const collection = unwrapExpression(node.expression);
      if (ts.isArrayLiteralExpression(collection)) {
        const routes = [];
        for (const entry of collection.elements) {
          const row = unwrapExpression(entry);
          if (!ts.isArrayLiteralExpression(row)) {
            routes.length = 0;
            break;
          }
          const first = row.elements[0];
          const value = first === undefined ? undefined : literal(first, info);
          if (value === undefined) {
            routes.length = 0;
            break;
          }
          routes.push(value);
        }
        if (routes.length) {
          if (ts.isArrayBindingPattern(pattern) && pattern.elements[0]) {
            const element = pattern.elements[0];
            if (ts.isBindingElement(element) && ts.isIdentifier(element.name))
              bindings.set(element.name.text, routes);
          } else if (ts.isIdentifier(pattern)) {
            bindings.set(pattern.text, routes);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(info.ast);
  return bindings;
}
function inspectRest(info, node) {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ["get", "post", "put", "delete", "patch"].includes(
      node.expression.name.text
    )
  ) {
    const firstArgument = node.arguments[0];
    const bound =
      firstArgument && ts.isIdentifier(firstArgument)
        ? loopRouteBindings(info).get(firstArgument.text)
        : undefined;
    const routes =
      bound ?? (firstArgument ? [literal(firstArgument, info)] : []);
    for (const route of routes)
      if (route?.startsWith("/api/"))
        capabilities.push({
          id: "rest:" + node.expression.name.text.toUpperCase() + ":" + route,
          transport: "rest",
          path: route,
          kind: node.expression.name.text.toUpperCase(),
          procedure: route.startsWith("/api/auth/email")
            ? "provider-verified-ordinary-user"
            : "explicit-http-transport",
          source: path.relative(app, info.full).split(path.sep).join("/"),
          line:
            info.ast.getLineAndCharacterOfPosition(node.getStart(info.ast))
              .line + 1,
          declarationSha256: crypto
            .createHash("sha256")
            .update(node.getText(info.ast).replace(/\s+/g, " "))
            .digest("hex"),
        });
  }
  ts.forEachChild(node, child => inspectRest(info, child));
}
for (const filename of [
  "server/_core/email-auth.ts",
  "server/_core/oauth.ts",
  "server/_core/storageProxy.ts",
  "server/_core/index.ts",
  "server/livekit-webhook.ts",
]) {
  const candidate = path.join(app, filename);
  if (!fs.existsSync(candidate)) continue;
  const info = moduleFor(candidate);
  inspectRest(info, info.ast);
}
if (unsupported.length)
  throw new Error("Incomplete app inventory: " + unsupported.join("; "));
capabilities.sort((a, b) => a.id.localeCompare(b.id, "en"));
if (new Set(capabilities.map(c => c.id)).size !== capabilities.length)
  throw new Error("Duplicate capability identity");
// Hash every production server/shared/schema module without evaluating it.
function inventoryProduction(directory) {
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, item.name);
    if (item.isDirectory()) inventoryProduction(filename);
    else if (
      /\.(?:ts|mjs)$/.test(item.name) &&
      !/\.(?:test|spec)\./.test(item.name)
    )
      moduleFor(filename);
  }
}
for (const directory of ["server", "shared", "drizzle"])
  inventoryProduction(path.join(app, directory));
const moduleRecords = [...modules.values()]
  .map(info => ({
    path: path.relative(app, info.full).split(path.sep).join("/"),
    sha256: crypto.createHash("sha256").update(info.text).digest("hex"),
  }))
  .sort((a, b) => a.path.localeCompare(b.path, "en"));
const git = (...gitArgs) =>
  execFileSync("git", gitArgs, { cwd: app, encoding: "utf8" }).trim();
if (git("status", "--porcelain"))
  throw new Error("App inventory requires clean pinned source");
const schemaSql = [];
for (const directory of ["operations/migrations", "drizzle/postgres"]) {
  const base = path.join(app, directory);
  for (const name of fs
    .readdirSync(base)
    .filter(name => name.endsWith(".sql"))
    .sort()) {
    const filename = path.join(base, name);
    schemaSql.push({
      path: `${directory}/${name}`,
      sha256: crypto
        .createHash("sha256")
        .update(fs.readFileSync(filename))
        .digest("hex"),
    });
  }
}
const acceptedCommit = git("rev-parse", "HEAD");
const result = {
  version: 1,
  appRepository: "mattwms76/Circles",
  appCommit: acceptedCommit,
  appTree: git("rev-parse", "HEAD^{tree}"),
  codeBaseline: acceptedCommit,
  scope:
    "All composed app tRPC procedures and explicit email/OAuth/storage/health HTTP routes; module hashes include production server/shared/schema semantics.",
  modules: moduleRecords,
  schemaSql,
  capabilities,
};
const output = path.join(project, "shared/app-capabilities.generated.json");
const content = JSON.stringify(result, null, 2) + "\n";
if (args.includes("--verify")) {
  if (
    JSON.stringify(JSON.parse(fs.readFileSync(output, "utf8"))) !==
    JSON.stringify(result)
  )
    throw new Error(
      "App capability inventory drifted: review mappings and regenerate against accepted source"
    );
} else fs.writeFileSync(output, content);
console.log(
  JSON.stringify({
    appCommit: result.appCommit,
    appTree: result.appTree,
    capabilities: capabilities.length,
    trpc: capabilities.filter(c => c.transport === "trpc").length,
    httpRoutes: capabilities.filter(c => c.transport === "rest").length,
    modules: modules.size,
    output,
    verified: args.includes("--verify"),
  })
);

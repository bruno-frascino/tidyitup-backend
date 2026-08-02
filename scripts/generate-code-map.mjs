#!/usr/bin/env node
// Generates docs/code-map.md — an AST-derived index of every exported symbol
// (functions, types, classes, routes, hooks, components) in the source tree.
//
// Usage:  node scripts/generate-code-map.mjs [rootDir] [outFile]
// (defaults: src/  and  docs/code-map.md)
//
// It uses the TypeScript compiler API to read the Abstract Syntax Tree and
// print compact signatures — no type-checking, no execution of the code.
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = process.argv[2] || join(HERE, '..', 'src');
const OUT = process.argv[3] || join(HERE, '..', 'docs', 'code-map.md');

const SOURCE_EXTS = new Set(['.ts', '.tsx']);

function isSourceFile(name) {
  return SOURCE_EXTS.has(extname(name));
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, acc);
    else if (isSourceFile(name)) acc.push(p);
  }
  return acc;
}

const hasModifier = (node, kind) =>
  Boolean(node.modifiers && node.modifiers.some((m) => m.kind === kind));

const isExported = (node) => hasModifier(node, ts.SyntaxKind.ExportKeyword);
const isDefault = (node) => hasModifier(node, ts.SyntaxKind.DefaultKeyword);

function collapse(text, max = 160) {
  const noComments = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const t = noComments.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function paramSignature(p) {
  let out = '';
  if (p.dotDotDotToken) out += '...';
  for (const mod of p.modifiers ?? []) {
    if ([ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ReadonlyKeyword].includes(mod.kind)) {
      out += `${mod.kind === ts.SyntaxKind.PublicKeyword ? 'public ' : mod.kind === ts.SyntaxKind.ProtectedKeyword ? 'protected ' : mod.kind === ts.SyntaxKind.PrivateKeyword ? 'private ' : 'readonly '}`;
    }
  }
  out += (p.name && p.name.getText()) || '';
  if (p.questionToken) out += '?';
  if (p.type) out += `: ${p.type.getText()}`;
  if (p.initializer) out += ' = …';
  return out;
}

function functionSignature(node, sf, nameOverride) {
  const name = nameOverride ?? (node.name ? node.name.getText() : '');
  const gen = node.typeParameters ? `<${node.typeParameters.map((tp) => tp.getText()).join(', ')}>` : '';
  const params = (node.parameters ?? []).map((p) => paramSignature(p)).join(', ');
  const ret = node.type ? `: ${node.type.getText()}` : '';
  const asyncKw = hasModifier(node, ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
  return `\`${asyncKw}function ${name}${gen}(${params})${ret}\``;
}

function arrowSignature(init, sf) {
  if (!init) return '';
  if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) return '';
  const gen = init.typeParameters ? `<${init.typeParameters.map((tp) => tp.getText()).join(', ')}>` : '';
  const params = (init.parameters ?? []).map((p) => paramSignature(p)).join(', ');
  const ret = init.type ? `: ${init.type.getText()}` : '';
  return ` = ${gen}(${params})${ret} => …`;
}

function interfaceMembers(node, sf) {
  const lines = [];
  for (const m of node.members) {
    if (ts.isPropertySignature(m) || ts.isMethodSignature(m) || ts.isIndexSignatureDeclaration(m)) {
      let head = m.name ? m.name.getText() : '[index]';
      if (ts.isIndexSignatureDeclaration(m)) {
        const param = m.parameters.map(paramSignature).join(', ');
        head = `[${param}]`;
      }
      const optional = m.questionToken ? '?' : '';
      const typeText = m.type ? (ts.isTypeLiteralNode(m.type) ? collapse(m.type.getText(), 120) : m.type.getText()) : '';
      const type = typeText ? `: ${typeText}` : '';
      const returnT = ts.isMethodSignature(m) && m.type ? `: ${m.type.getText()}` : '';
      lines.push(`  - \`${head}${optional}${type}${returnT}\``);
    }
  }
  return lines;
}

function classMethods(node, sf) {
  const lines = [];
  for (const m of node.members) {
    if (ts.isMethodDeclaration(m) && m.name) {
      const isPrivate = hasModifier(m, ts.SyntaxKind.PrivateKeyword);
      if (isPrivate) continue;
      const staticKw = hasModifier(m, ts.SyntaxKind.StaticKeyword) ? 'static ' : '';
      const gen = m.typeParameters ? `<${m.typeParameters.map((tp) => tp.getText()).join(', ')}>` : '';
      const params = (m.parameters ?? []).map((p) => paramSignature(p)).join(', ');
      const ret = m.type ? `: ${m.type.getText()}` : '';
      lines.push(`  - \`${staticKw}${m.name.getText()}${gen}(${params})${ret}\``);
    }
  }
  return lines;
}

function describe(node, sf) {
  const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;

  // export default (anonymous or named)
  if (isDefault(node)) {
    const kind = ts.isFunctionDeclaration(node)
      ? functionSignature(node, sf, node.name?.getText() ?? 'default')
      : ts.isClassDeclaration(node)
        ? classHeader(node, sf, node.name?.getText() ?? 'default')
        : ts.isVariableStatement(node)
          ? variableLine(node, sf, 'default')
          : `\`default ${collapse(node.getText(sf), 200)}\``;
    return `export default ${kind}`;
  }

  if (ts.isFunctionDeclaration(node) && isExported(node)) {
    return [functionSignature(node, sf)];
  }

  if (ts.isVariableStatement(node) && isExported(node)) {
    return [variableLine(node, sf)];
  }

  if (ts.isInterfaceDeclaration(node) && isExported(node)) {
    const gen = node.typeParameters ? `<${node.typeParameters.map((tp) => tp.getText()).join(', ')}>` : '';
    const members = interfaceMembers(node, sf);
    return [`\`interface ${node.name.getText()}${gen}\``, ...members];
  }

  if (ts.isTypeAliasDeclaration(node) && isExported(node)) {
    return [`\`type ${node.name.getText()} = ${collapse(node.type.getText())}\``];
  }

  if (ts.isEnumDeclaration(node) && isExported(node)) {
    return [`\`enum ${node.name.getText()} { ${collapse(node.members.map((m) => m.name.getText()).join(' | '), 200)} }\``];
  }

  if (ts.isClassDeclaration(node) && isExported(node)) {
    return [classHeader(node, sf), ...classMethods(node, sf)];
  }

  if (ts.isExportDeclaration(node)) {
    const mod = node.moduleSpecifier ? ` from '${node.moduleSpecifier.getText().replace(/['"]/g, '')}'` : '';
    if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      const names = node.exportClause.elements.map((e) => e.name.getText()).join(', ');
      return [`\`export { ${names} }${mod}\``];
    }
    if (node.exportClause && ts.isNamespaceExport(node.exportClause)) {
      return [`\`export * as ${node.exportClause.name.getText()}${mod}\``];
    }
    return [`\`export *${mod}\``];
  }

  if (ts.isExportAssignment(node)) {
    const expr = node.expression.getText(sf);
    return [`\`export default ${collapse(expr, 200)}\``];
  }

  return null;
}

function variableLine(node, sf, nameOverride) {
  const kw = node.declarationList.flags & ts.NodeFlags.Const ? 'const' : node.declarationList.flags & ts.NodeFlags.Let ? 'let' : 'var';
  const out = [];
  for (const decl of node.declarationList.declarations) {
    const name = nameOverride ?? ((decl.name && decl.name.getText()) || '');
    const type = decl.type ? `: ${decl.type.getText()}` : objectLiteralPseudoType(decl.initializer);
    const initFn = arrowSignature(decl.initializer, sf) || callAnnotation(decl.initializer);
    out.push(`\`export ${kw} ${name}${type}${initFn}\``);
  }
  return out.length === 1 ? out[0] : out;
}

// For `export const api = axios.create({ ... })` style bindings, show the factory
// call (e.g. `axios.create`, `forwardRef`) instead of dropping it entirely.
function callAnnotation(init) {
  if (!init || !ts.isCallExpression(init) || !ts.isPropertyAccessExpression(init.expression)) return '';
  const callee = init.expression.expression;
  if (!ts.isIdentifier(callee)) return '';
  return ` = ${callee.text}.${init.expression.name.text}(…)`;
}

// For `export const env = { ... }` without an explicit type annotation, derive a
// lightweight pseudo-type from the literal so the shape is visible at a glance.
function objectLiteralPseudoType(init) {
  if (!init || !ts.isObjectLiteralExpression(init)) return '';
  const props = [];
  for (const p of init.properties) {
    if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) continue;
    const v = p.initializer;
    let t = '?';
    if (ts.isStringLiteral(v) || ts.isTemplateExpression(v)) t = 'string';
    else if (ts.isNumericLiteral(v)) t = 'number';
    else if (v.kind === ts.SyntaxKind.TrueKeyword || v.kind === ts.SyntaxKind.FalseKeyword) t = 'boolean';
    else if (ts.isBinaryExpression(v) && v.operatorToken.kind === ts.SyntaxKind.BarBarToken && (ts.isStringLiteral(v.right) || ts.isTemplateExpression(v.right))) t = 'string';
    else if (ts.isCallExpression(v) && ts.isIdentifier(v.expression) && ['parseInt', 'parseFloat', 'Number'].includes(v.expression.text)) t = 'number';
    else if (ts.isBinaryExpression(v) && v.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && ts.isPropertyAccessExpression(v.left) && v.left.expression.getText().endsWith('process.env')) t = 'boolean';
    props.push(`${p.name.text}: ${t}`);
  }
  return props.length ? `: { ${props.join(', ')} }` : '';
}

function classHeader(node, sf, nameOverride) {
  const name = nameOverride ?? (node.name ? node.name.getText() : '');
  const gen = node.typeParameters ? `<${node.typeParameters.map((tp) => tp.getText()).join(', ')}>` : '';
  const ext = node.heritageClauses
    ? node.heritageClauses.map((hc) => hc.types.map((t) => t.getText()).join(', ')).join(' ')
    : '';
  return `\`class ${name}${gen}${ext ? ` ${ext}` : ''}\``;
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'use']);

function httpRoutes(sf) {
  const rows = [];
  for (const stmt of sf.statements) {
    if (!ts.isExpressionStatement(stmt)) continue;
    const e = stmt.expression;
    if (!ts.isCallExpression(e)) continue;
    const callee = e.expression;
    if (!ts.isPropertyAccessExpression(callee)) continue;
    const method = callee.name.text.toLowerCase();
    if (!HTTP_METHODS.has(method)) continue;

    const arg0 = e.arguments[0];
    let path = '?';
    if (arg0 && ts.isStringLiteral(arg0)) path = arg0.text;
    else if (arg0 && ts.isArrayLiteralExpression(arg0)) path = `[${arg0.elements.map((a) => a.getText()).join(', ')}]`;

    const handler = e.arguments[e.arguments.length - 1];
    let handlerName = '…';
    if (handler) {
      if (ts.isIdentifier(handler) || ts.isPropertyAccessExpression(handler)) handlerName = handler.getText();
      else handlerName = 'inline';
    }

    // Skip plain `app.use(middleware)` / `app.use(express.json())` setup lines —
    // only keep `use` calls with a literal mount path or a named middleware.
    if (method === 'use' && path === '?' && handlerName === 'inline') continue;

    const line = sf.getLineAndCharacterOfPosition(stmt.getStart()).line + 1;
    rows.push(`- \`:${line}\` \`${method.toUpperCase()} ${path}\` → ${handlerName}`);
  }
  return rows;
}

// ---- main ----
const files = walk(ROOT).sort();
const sections = [];

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const kind = extname(file) === '.tsx' ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);

  const rows = [];
  for (const stmt of sf.statements) {
    const desc = describe(stmt, sf);
    if (!desc) continue;
    const line = sf.getLineAndCharacterOfPosition(stmt.getStart()).line + 1;
    if (Array.isArray(desc)) {
      const [first, ...rest] = desc;
      rows.push(`- \`:${line}\` ${first}`);
      rows.push(...rest.map((r) => `    ${r}`));
    } else {
      rows.push(`- \`:${line}\` ${desc}`);
    }
  }

  const routes = httpRoutes(sf);
  if (routes.length > 0) {
    rows.push('');
    rows.push('**HTTP routes**');
    rows.push(...routes);
  }

  if (rows.length === 0) continue;

  const rel = relative(join(HERE, '..'), file);
  sections.push(`## ${rel}\n\n${rows.join('\n')}\n`);
}

const header = [
  `# Code map`,
  ``,
  `Generated by \`scripts/generate-code-map.mjs\` (TypeScript compiler API) via \`npm run code-map\`.`,
  `**Do not edit by hand** — re-run the command after changing exports.`,
  ``,
  `${sections.length} file${sections.length === 1 ? '' : 's'} with exported symbols.`,
  ``,
  sections.join('\n').trimEnd(),
  '',
].join('\n');

writeFileSync(OUT, `${header}\n`);
console.log(`Wrote ${OUT} (${sections.length} files)`);

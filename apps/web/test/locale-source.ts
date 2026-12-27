import { readdirSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';
import ts from 'typescript';
import { compileTemplate, parse } from 'vue/compiler-sfc';

function sourceFile(name: string, text: string) {
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
}

function scripts(name: string, text: string) {
  if (!name.endsWith('.vue')) return [sourceFile(name, text)];

  const { descriptor, errors } = parse(text, { filename: name });
  if (errors.length) throw new Error(`${name}: ${errors.join(', ')}`);
  const result = [descriptor.script, descriptor.scriptSetup]
    .filter((block) => block !== null)
    .map((block) => sourceFile(`${name}.ts`, block.content));
  if (descriptor.template) {
    const template = compileTemplate({
      source: descriptor.template.content,
      filename: name,
      id: name,
    });
    if (template.errors.length) throw new Error(`${name}: ${template.errors.join(', ')}`);
    result.push(sourceFile(`${name}.js`, template.code));
  }
  return result;
}

function literals(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node))
    return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  if (ts.isParenthesizedExpression(node)) return literals(node.expression);
  return [];
}

// These maps are private to their callers. Read their literal values from source
// so a new mapping is covered without exporting it or copying its values.
const keyMaps: Record<string, string> = {
  'shared/api/error-messages.ts': 'KEY_BY_CODE',
  'modules/unsaved/application/describe-unsaved.ts': 'REASONS',
  'modules/accounts/ui/AccountDetailPage.vue': 'ORIGIN_KEYS',
  'modules/savings/ui/ResultsBars.vue': 'WITHOUT_BAR',
};

export function translationReferences(name: string, text: string) {
  const keys: string[] = [];
  const calls: { key: string; supplied: string[] }[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name
        : node.expression;
      if (ts.isIdentifier(callee)) {
        const [key, fallback] = node.arguments;
        if (key && ['t', '$t'].includes(callee.text)) {
          for (const literal of literals(key)) {
            keys.push(literal);
            if (!fallback) calls.push({ key: literal, supplied: [] });
            if (fallback && ts.isObjectLiteralExpression(fallback)) {
              const names = fallback.properties.map((prop) => prop.name);
              if (
                names.every(
                  (name) => name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)),
                )
              ) {
                const supplied = names.map(
                  (name) => (name as ts.Identifier | ts.StringLiteral).text,
                );
                if (node.arguments.length >= 3) supplied.push('n', 'count');
                calls.push({ key: literal, supplied });
              }
            }
          }
        }
        if (fallback && ['errorKeyFor', 'errorKeyForCode'].includes(callee.text)) {
          keys.push(...literals(fallback));
        }
      }
    }
    if (ts.isVariableDeclaration(node) && node.name.getText() === keyMaps[name]) {
      const map = node.initializer;
      if (!map || !ts.isObjectLiteralExpression(map))
        throw new Error(`Expected a key map in ${name}`);
      for (const prop of map.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteralLike(prop.initializer)) {
          throw new Error(`Expected a literal translation key in ${name}: ${prop.getText()}`);
        }
        keys.push(prop.initializer.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const script of scripts(name, text)) visit(script);
  return { keys, calls };
}

export function appTranslationReferences() {
  const root = new URL('../src/', import.meta.url);
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|vue)$/.test(name))
    .map((name) => translationReferences(name, readFileSync(new URL(name, root), 'utf8')));
}

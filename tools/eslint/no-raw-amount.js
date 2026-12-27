/**
 * Hiding amounts works because every amount becomes a string in one place, the
 * formatters of `shared/money` and `MoneyText`. An amount printed any other way
 * stays readable while the rest of the page is masked, and nothing looks wrong.
 *
 * The rule reads names, not types: it knows an amount by what it is called. It
 * catches the slip, not somebody who renames the value on the way.
 */
const AMOUNT =
  /^(amount|balance|total|limit|price|cost|delta|turnover|worth|capital)$|(Amount|Balance|Total|Limit|Price|Cost|Delta|Worth|Capital)$/;

/** Attributes and props whose value a person sees or hears. */
const SPOKEN = /^(title|alt|label|placeholder|description|aria-.+|data-.+)$/;

const MESSAGE =
  'Print an amount through MoneyText or a formatter of @/shared/money: this one stays readable while amounts are hidden.';

/** The parts of an expression that end up in the text it makes. */
function printed(node) {
  switch (node?.type) {
    case 'ConditionalExpression':
      return [...printed(node.consequent), ...printed(node.alternate)];
    case 'LogicalExpression':
      return node.operator === '&&'
        ? printed(node.right)
        : [...printed(node.left), ...printed(node.right)];
    case 'BinaryExpression':
      return node.operator === '+' ? [...printed(node.left), ...printed(node.right)] : [];
    case 'TemplateLiteral':
      return node.expressions.flatMap(printed);
    case 'ChainExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
      return printed(node.expression);
    case 'CallExpression':
      // `x.toString()` is still x; any other call is taken for a formatter.
      return /^(toString|toFixed)$/.test(node.callee.property?.name ?? '')
        ? printed(node.callee.object)
        : [];
    case 'Identifier':
      return AMOUNT.test(node.name) ? [node] : [];
    case 'MemberExpression':
      // `amount.value` is the ref of that name.
      if (!node.computed && node.property.name === 'value') return printed(node.object);
      return !node.computed && AMOUNT.test(node.property.name) ? [node] : [];
    default:
      return [];
  }
}

export default {
  meta: { type: 'problem', schema: [], messages: { raw: MESSAGE } },
  create(context) {
    const report = (node) => context.report({ node, messageId: 'raw' });
    const check = (node) => printed(node).forEach(report);

    const anywhere = {
      CallExpression(node) {
        const name = node.callee.property?.name ?? node.callee.name;
        if (name === 'toLocaleString') report(node);
        if (name !== 't') return;
        for (const arg of node.arguments.slice(1)) {
          if (arg.type !== 'ObjectExpression') continue;
          for (const property of arg.properties) if (property.value) check(property.value);
        }
      },
      'MemberExpression[object.name="Intl"][property.name="NumberFormat"]'(node) {
        // A share of something is not an amount.
        const options = node.parent.arguments?.[1]?.properties ?? [];
        if (!options.some((p) => p.key?.name === 'style' && p.value.value === 'percent'))
          report(node);
      },
    };

    const template = {
      ...anywhere,
      'VElement > VExpressionContainer'(node) {
        check(node.expression);
      },
      'VAttribute[directive=true]'(node) {
        const { name, argument } = node.key;
        const spoken = name.name === 'bind' && SPOKEN.test(argument?.name ?? '');
        if (spoken || name.name === 'text') check(node.value?.expression);
      },
    };

    const services = context.sourceCode.parserServices;
    return services.defineTemplateBodyVisitor
      ? services.defineTemplateBodyVisitor(template, anywhere)
      : anywhere;
  },
};

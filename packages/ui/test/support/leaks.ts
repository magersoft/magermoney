/**
 * Looks for a known amount everywhere a page can keep one: text, comments,
 * attributes, field values and the tab's title, portals included when `root`
 * is the document. Only digits are compared, so «1 234 567,89» and the lockup's
 * separate spans are found by "1234567.89". Use amounts of six digits and more:
 * a short one also turns up in dates and class names.
 *
 * It cannot see a value drawn as a shape or an order. For that, render the
 * hidden screen twice with different amounts and compare the two `innerHTML`.
 */
export function leaks(root: Document | Element, amounts: readonly string[]): string[] {
  const digits = (text: string) => text.replace(/\D/g, '');
  const wanted = amounts.map((amount) => digits(amount.split('.')[0]!));
  if (wanted.some((value) => value.length < 6)) throw new Error('Use amounts of six digits');
  const found: string[] = [];
  const look = (where: string, text: string | null) => {
    if (text && wanted.some((value) => digits(text).includes(value))) found.push(where);
  };

  const page = 'documentElement' in root;
  if (page) look('document.title', root.title);
  const top = page ? root.documentElement : root;
  look('text', top.textContent);
  for (const element of [top, ...top.querySelectorAll('*')]) {
    const name = element.tagName.toLowerCase();
    for (const { name: attribute, value } of element.attributes)
      look(`${name}[${attribute}]`, value);
    for (const child of element.childNodes)
      if (child.nodeType === Node.COMMENT_NODE) look('comment', child.textContent);
    if ('value' in element && typeof element.value === 'string')
      look(`${name}.value`, element.value);
  }
  return found;
}

/**
 * The categories a variable budget is usually about. Not data: suggestions
 * under the field, so that the usual one is a tap and not a word to type.
 *
 * Only the key and the emoji live here; the name is a locale string, because
 * every word a person reads does (`budgets.palette.<key>`). Anything the
 * palette does not have is typed in and becomes a budget just the same.
 */
export interface PaletteCategory {
  key: string;
  emoji: string;
}

export const BUDGET_PALETTE: readonly PaletteCategory[] = [
  { key: 'groceries', emoji: '🛒' },
  { key: 'dining', emoji: '🍽' },
  { key: 'transport', emoji: '🚕' },
  { key: 'health', emoji: '💊' },
  { key: 'fun', emoji: '🎬' },
  { key: 'clothes', emoji: '👕' },
  { key: 'home', emoji: '🏠' },
  { key: 'gifts', emoji: '🎁' },
] as const;

/** One of them, in the person's language. */
export interface SuggestedCategory extends PaletteCategory {
  name: string;
}

/** Whether what is in the field is this category, tapped or typed out. */
export const isCategory = (category: SuggestedCategory, typed: string): boolean =>
  category.name.toLowerCase() === typed.trim().toLowerCase();

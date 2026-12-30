import { BANK_BRANDS, type CardFill } from '@magermoney/ui';

// Only whole names match. Keep these aliases out of the grouping key:
// a spelling change must not reorder the palette of unrelated accounts.
const aliases: Record<keyof typeof BANK_BRANDS, string[]> = {
  'Alfa-Bank': ['alfa', 'альфа', 'альфабанк', 'альфабэнк'],
  'American Express': ['amex', 'американэкспресс'],
  'Bank of America': ['bofa', 'банкофамерика'],
  Barclays: ['барклайс', 'барклиз'],
  BCA: ['bankcentralasia', 'бца', 'бка', 'бса', 'бисиэй'],
  bunq: ['бунк'],
  Bybit: ['байбит'],
  'Caixa Geral de Depósitos': [
    'cgd',
    'кайшажералдедепозитос',
    'сиджиди',
    'кайшажералдедепозитуш',
    'сгд',
  ],
  'Capital One': ['капиталуан'],
  'Cash App': ['кэшапп'],
  Chase: ['jpmorganchase', 'чейз'],
  Citi: ['сити'],
  Coinbase: ['коинбейс', 'койнбейс'],
  'Commonwealth Bank': ['commonwealth', 'commbank'],
  'Crypto.com': ['криптоком'],
  DBS: ['дбс'],
  'E*TRADE': ['etrade'],
  Fidelity: ['фиделити'],
  HSBC: ['эйчэсбиси'],
  ING: ['инг'],
  Klarna: ['кларна'],
  Kraken: ['кракен'],
  'Lloyds Bank': ['lloyds', 'ллойдс'],
  MetaMask: ['метамаск'],
  'Millennium bcp': ['милленниумбсп'],
  Monzo: ['монзо'],
  N26: ['н26'],
  Nickel: ['никель', 'никел', 'никэль'],
  Nordea: ['нордеа'],
  Nubank: ['нубанк'],
  Openbank: ['опенбанк'],
  PayPal: ['пейпал', 'пэйпал'],
  Raiffeisen: ['райффайзен', 'райфайзен'],
  RBC: ['royalbankofcanada'],
  Robinhood: ['робингуд'],
  Santander: ['сантандер'],
  SoFi: ['софи'],
  Square: ['сквер'],
  'Starling Bank': ['starling', 'старлинг'],
  Stripe: ['страйп'],
  'TD Bank': ['td', 'торонтодоминион'],
  'Trust Wallet': ['трасткошелек'],
  'U.S. Bank': ['usbank'],
  Venmo: ['венмо'],
  Visa: ['виза'],
  'Wells Fargo': ['веллсфарго', 'уэллсфарго'],
  'Western Union': ['вестернюнион'],
  Westpac: ['вестпак'],
  Wise: ['transferwise', 'вайз'],
  Zelle: ['зелле'],
};

const normal = (name: string) =>
  name
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('ó', 'o')
    .replace(/[\s\p{Pd}]/gu, '');
function buildNames() {
  const names = new Map<string, CardFill>();
  for (const name of Object.keys(aliases) as (keyof typeof aliases)[]) {
    for (const alias of [name, ...aliases[name]]) {
      const key = normal(alias);
      names.set(key, BANK_BRANDS[name]);
    }
  }
  return names;
}
// The accounts barrel is also imported at startup, before a palette is needed.
let names: Map<string, CardFill> | undefined;
export function brand(name: string) {
  names ??= buildNames();
  const key = normal(name);
  return names.get(key) ?? names.get(key.replace(/^(bank|банк)|(bank|банк)$/u, ''));
}

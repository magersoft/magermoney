import type { CardFill } from './palette';

// Source sRGB and references in TASK-213. Preserve the OKLCH hue, adjusting
// lightness for the ink and the stock palette, reducing chroma to fit sRGB.
export const BANK_BRANDS = {
  'Alfa-Bank': { l: 0.5341, c: 0.2187, h: 29.31, ink: 'light' }, // #ef3124
  'American Express': { l: 0.446, c: 0.1394, h: 253.5, ink: 'light' }, // #006fcf
  'Bank of America': { l: 0.5339, c: 0.2145, h: 22.24, ink: 'light' }, // #e31837
  Barclays: { l: 0.708, c: 0.1489, h: 234.36, ink: 'dark' }, // #00aeef
  BCA: { l: 0.4432, c: 0.1337, h: 252.22, ink: 'light' }, // #0060af
  bunq: { l: 0.4932, c: 0.1253, h: 153.7, ink: 'light' }, // #008145
  Bybit: { l: 0.1831, c: 0.004, h: 285.99, ink: 'light', accent: '#f7a600' }, // #121214
  'Caixa Geral de Depósitos': { l: 0.4397, c: 0.1257, h: 250.37, ink: 'light' }, // #0072c6
  'Capital One': { l: 0.3192, c: 0.0708, h: 238.5, ink: 'light' }, // #013d5b
  'Cash App': { l: 0.7859, c: 0.2646, h: 142.81, ink: 'dark' }, // #00e013
  Chase: { l: 0.4532, c: 0.1488, h: 254.94, ink: 'light' }, // #005eb8
  Citi: { l: 0.4369, c: 0.1118, h: 245.76, ink: 'light' }, // #056dae
  Coinbase: { l: 0.5252, c: 0.2618, h: 262.87, ink: 'light' }, // #0052ff
  'Commonwealth Bank': { l: 0.882, c: 0.1801, h: 94.74, ink: 'dark' }, // #fed508
  'Crypto.com': { l: 0.1975, c: 0.0945, h: 262.44, ink: 'light' }, // #000f3f
  DBS: { l: 0.5336, c: 0.2179, h: 28.41, ink: 'light' }, // #ee1818
  'E*TRADE': { l: 0.4534, c: 0.2178, h: 291.13, ink: 'light' }, // #6633cc
  Fidelity: { l: 0.4929, c: 0.1531, h: 140.77, ink: 'light' }, // #368727
  HSBC: { l: 0.5334, c: 0.2179, h: 27.81, ink: 'light' }, // #db0011
  ING: { l: 0.7988, c: 0.1204, h: 42.28, ink: 'dark' }, // #ff6200
  Klarna: { l: 0.8591, c: 0.0874, h: 352.7, ink: 'dark' }, // #ffa8cd
  Kraken: { l: 0.3905, c: 0.1963, h: 289.26, ink: 'light' }, // #4a1ba4
  'Lloyds Bank': { l: 0.6865, c: 0.1512, h: 160.5, ink: 'dark' }, // #11b67a
  MetaMask: { l: 0.5274, c: 0.1764, h: 36.92, ink: 'light' }, // #fa4b00
  'Millennium bcp': { l: 0.5354, c: 0.2146, h: 6.5, ink: 'light' }, // #d1005d
  Monzo: { l: 0.7183, c: 0.1756, h: 28.91, ink: 'dark' }, // #ff4f40
  N26: { l: 0.6857, c: 0.0982, h: 177.89, ink: 'dark' }, // #48ac98
  Nickel: { l: 0.7972, c: 0.1217, h: 41.42, ink: 'dark' }, // #ff5f00
  Nordea: { l: 0.3175, c: 0.22, h: 264.05, ink: 'light' }, // #00009f
  Nubank: { l: 0.4367, c: 0.2284, h: 303.74, ink: 'light' }, // #820ad1
  Openbank: { l: 0.5344, c: 0.2131, h: 15.52, ink: 'light' }, // #dc0949
  PayPal: { l: 0.3046, c: 0.1363, h: 261.42, ink: 'light' }, // #003088
  Raiffeisen: { l: 0.9414, c: 0.1978, h: 105.6, ink: 'dark' }, // #fff215
  RBC: { l: 0.3708, c: 0.1731, h: 262.12, ink: 'light' }, // #003399
  Robinhood: { l: 0.9307, c: 0.2286, h: 123.09, ink: 'dark' }, // #ccff00
  Santander: { l: 0.5342, c: 0.219, h: 29.23, ink: 'light' }, // #ec0000
  SoFi: { l: 0.689, c: 0.1217, h: 221.74, ink: 'dark' }, // #00a2c7
  Square: { l: 0.518, c: 0.2142, h: 260.26, ink: 'light' }, // #006aff
  'Starling Bank': { l: 0.2721, c: 0.0524, h: 319.43, ink: 'light' }, // #321e37
  Stripe: { l: 0.5211, c: 0.2679, h: 277.43, ink: 'light' }, // #533afd
  'TD Bank': { l: 0.6798, c: 0.1954, h: 140.43, ink: 'dark' }, // #43b02a
  'Trust Wallet': { l: 0.4527, c: 0.3127, h: 264.38, ink: 'light' }, // #0500ff
  'U.S. Bank': { l: 0.2967, c: 0.1563, h: 263.4, ink: 'light' }, // #001e79
  Venmo: { l: 0.6986, c: 0.1614, h: 252.97, ink: 'dark' }, // #008cff
  Visa: { l: 0.4299, c: 0.2306, h: 265.61, ink: 'light' }, // #1434cb
  'Wells Fargo': { l: 0.5337, c: 0.2148, h: 25.83, ink: 'light' }, // #d71e28
  'Western Union': { l: 0.8987, c: 0.1857, h: 97.86, ink: 'dark' }, // #ffdd00
  Westpac: { l: 0.5334, c: 0.2169, h: 28.39, ink: 'light' }, // #dc241f
  Wise: { l: 0.857, c: 0.1698, h: 134.56, ink: 'dark' }, // #9fe870
  Zelle: { l: 0.4483, c: 0.2433, h: 294.25, ink: 'light' }, // #6d1ed4
} as const satisfies Record<string, CardFill>;

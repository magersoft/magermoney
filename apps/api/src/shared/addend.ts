import { Decimal } from '@magermoney/domain';

// PostgreSQL numeric can keep 131072 digits before the point and 16383 after.
// Only add and subtract here. Conversion and rounding belong to Money.
export const Addend = Decimal.clone({ precision: 150_000 });

/* A second formatter, which knows nothing about the mask. */
export const print = (value: number) => new Intl.NumberFormat('ru').format(value);

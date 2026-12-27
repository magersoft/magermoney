import {
  compile,
  type MessageCompiler,
  type MessageContext,
  type MessageFunctionCallable,
} from '@intlify/core-base';
import { vi } from 'vitest';

const strictCompile: MessageCompiler = (source, options) => {
  const format = compile(source, options) as MessageFunctionCallable;
  const required = (parameter: string | number, value: unknown) => {
    if (value === undefined) {
      throw new Error(
        `Missing translation parameter ${options.locale}:${options.key} {${parameter}}`,
      );
    }
    return value;
  };

  return <T = string>(ctx: MessageContext<T>) =>
    format({
      ...ctx,
      named: (key) => required(key, ctx.named(key)),
      list: (index) => required(index, ctx.list(index)),
    });
};

// Keep fallback enabled and fail on missing lookups or interpolation in rendered tests.
vi.mock(import('vue-i18n'), async (importOriginal) => {
  const i18n = await importOriginal();
  return {
    ...i18n,
    createI18n: (options: Parameters<typeof i18n.createI18n>[0]) =>
      i18n.createI18n({
        ...options,
        messageCompiler: strictCompile,
        missing(locale, key) {
          throw new Error(`Missing translation ${locale}:${key}`);
        },
      }),
  };
});

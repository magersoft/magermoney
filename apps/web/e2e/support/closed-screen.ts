import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';

/** Under this name the reporter prints what a failed test has left on the closed screen. */
export const CLOSED_SCREEN = 'closed-screen';

type Texts = Record<string, unknown>;
const locales = ['ru', 'en'].map(
  (name) =>
    JSON.parse(
      readFileSync(join(import.meta.dirname, `../../src/locales/${name}.json`), 'utf8'),
    ) as Texts,
);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Every line the closed screen can say, by its key. A number inside one is not kept. */
const lines = locales.flatMap((texts) =>
  ['lock', 'privacyUnavailable', 'storageUnavailable', 'pinReset', 'route'].flatMap((group) =>
    Object.entries((texts[group] ?? {}) as Texts).flatMap(([key, text]) =>
      typeof text !== 'string'
        ? []
        : text.split(' | ').map((form) => ({
            key: `${group}.${key}`,
            is: new RegExp(
              `^${form
                .split(/\{\w+\}/)
                .map(escape)
                .join('.+')}$`,
            ),
          })),
    ),
  ),
);
const keyOf = (text: string) => lines.find(({ is }) => is.test(text))?.key ?? 'unknown text';

/** Runs in the page, so it stands alone. What it reads stays in memory until `tell` has named it. */
export function look() {
  const screen = document.querySelector('[data-slot="lock-screen"]');
  const page = {
    visible: document.visibilityState === 'visible',
    focused: document.hasFocus(),
  };
  if (!screen) return { page, screen: null };
  const said = '[role="alert"], [role="status"]';
  const field = screen.querySelector<HTMLInputElement>('[data-slot="pin-field"] input');
  const focus = document.activeElement;
  return {
    page,
    screen: {
      texts: [...screen.querySelectorAll(`h1, ${said}, :is(${said}) *`)]
        .filter((el) => !el.childElementCount)
        .map((el) => (el.textContent ?? '').trim().replace(/\s+/g, ' ')),
      buttons: [...screen.querySelectorAll<HTMLButtonElement>('button')].map((el) => ({
        id: el.dataset.testid ?? '',
        off: el.disabled,
      })),
      digits: field && field.value.length,
      held: field?.getAttribute('aria-disabled') === 'true',
      focus:
        !focus || focus === document.body
          ? ''
          : focus === field
            ? 'field'
            : focus.tagName === 'H1'
              ? 'heading'
              : ((focus as HTMLElement).dataset.testid ?? 'something else'),
    },
  };
}

const buttons = [
  'lock-passkey',
  'lock-forgot',
  'lock-cancel',
  'lock-reload',
  'lock-retry',
  'reset-again',
];
const places = [...buttons, 'field', 'heading', 'something else'];
const known = (name: string, names: string[]) => (names.includes(name) ? name : 'unknown');

/**
 * In our own words only. A page can hold amounts, a name and the PIN, and the
 * output of CI is public: a text is named by its key, or not at all.
 */
export function tell({ page, screen }: ReturnType<typeof look>): string {
  const tab = `${page.visible ? 'visible' : 'hidden'}, ${page.focused ? 'focused' : 'not focused'}`;
  if (!screen) return `no closed screen; tab: ${tab}`;
  const { digits } = screen;
  return [
    `says: ${screen.texts.map(keyOf).join(', ') || 'nothing'}`,
    `buttons: ${screen.buttons.map(({ id, off }) => known(id, buttons) + (off ? ' (off)' : '')).join(', ') || 'none'}`,
    `PIN: ${digits === null ? 'no field' : digits === 0 ? 'empty' : digits < 6 ? 'begun' : 'typed'}${screen.held ? ', held' : ''}`,
    `focus: ${screen.focus ? known(screen.focus, places) : 'nowhere'}`,
    `tab: ${tab}`,
  ].join('; ');
}

const LIMIT = 2000;
async function tellPage(page: Page) {
  // A page that hangs is the very thing being looked for, and it must not hang the report.
  const late = new Promise<string>((resolve) => setTimeout(resolve, LIMIT, 'did not answer'));
  return Promise.race([page.evaluate(look).then(tell, () => 'could not be read'), late]);
}

/** One line for each page of the test, for the reporter. */
export async function closedScreens(context: BrowserContext) {
  const told = await Promise.all(context.pages().map(tellPage));
  return told.map((description, i) => ({
    type: CLOSED_SCREEN,
    description: `page ${i + 1} ${description}`,
  }));
}

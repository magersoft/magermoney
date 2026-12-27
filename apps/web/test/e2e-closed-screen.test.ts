import { afterEach, expect, it } from 'vitest';
import { look, tell } from '../e2e/support/closed-screen';
import ru from '../src/locales/ru.json';
import en from '../src/locales/en.json';

const screen = (body: string) => {
  document.body.innerHTML = `<p>Copper jar € 734,29</p><div data-slot="lock-screen">${body}</div>`;
  return tell(look());
};
afterEach(() => (document.body.innerHTML = ''));

it('names what the closed screen says and offers, in either language', () => {
  const said = screen(`
    <h1>${ru.lock.title}</h1>
    <button data-testid="lock-passkey" disabled>${ru.lock.openBy.other}</button>
    <p role="alert"> ${en.lock.unfinished} </p>
    <div data-slot="pin-field"><input aria-disabled="true" /></div>
    <button data-testid="lock-cancel">${ru.lock.cancel}</button>`);
  expect(said).toContain('says: lock.title, lock.unfinished; ');
  expect(said).toContain('buttons: lock-passkey (off), lock-cancel; ');
  expect(said).toContain('PIN: empty, held; focus: nowhere; tab: ');
});

it('keeps the PIN, amounts, names and any text it does not know to itself', () => {
  document.body.innerHTML = '';
  const said = screen(`
    <h1>Anna 734.29</h1>
    <div role="alert"><p>${ru.lock.pausedFor.split(' | ')[2]!.replace('{n}', '29')}</p><p>anna@example.com</p></div>
    <button data-testid="account-734">€ 734,29</button>
    <div data-slot="pin-field"><input /></div>`);
  document.querySelector('input')!.value = '135790';
  document.querySelector<HTMLElement>('[data-testid="account-734"]')!.focus();
  const typed = tell(look());
  expect(said).toContain('says: unknown text, lock.paused, unknown text; buttons: unknown;');
  expect(typed).toContain('PIN: typed; focus: unknown;');
  for (const line of [said, typed]) expect(line).not.toMatch(/\d|Anna|anna|€/);
});

it('says so when there is no closed screen', () => {
  document.body.innerHTML = '<h1>Copper jar € 734,29</h1>';
  expect(tell(look())).toMatch(/^no closed screen; tab: [a-z, ]+$/);
});

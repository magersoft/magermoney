import { describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises } from '@vue/test-utils';
import { amountsSwitch } from './fixtures/hidden-amounts.js';
import { useDisplayCurrency } from '../src/modules/rates/application/use-display-currency';
import ru from '../src/locales/ru.json';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import { apiOf, json, mountAt } from './fixtures/income-mount.js';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const ID = '44444444-4444-4444-8444-444444444444';

const assetDto = (over: object = {}) => ({
  id: ID,
  name: 'BMW 530e',
  icon: null,
  color: null,
  currency: 'USD',
  countsInTotal: true,
  acquiredOn: null,
  purchasePrice: null,
  archivedAt: null,
  value: '30000',
  valuedOn: '2026-09-01',
  ...over,
});

const body = () => new DOMWrapper(document.body);

const mountAsset = (refuse = false) => {
  const writes: { method: string; path: string; body: unknown }[] = [];
  const fetch = apiOf((p, init) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      writes.push({ method, path: p, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (refuse) return json({ error: { code: 'internal', message: 'boom' } }, 500);
      return json(assetDto({ archivedAt: '2026-09-24T10:00:00.000Z' }));
    }
    if (p === '/assets') return json([assetDto()]);
    if (p === `/assets/${ID}/valuations`) return json([]);
    return undefined;
  });
  return mountAt(AssetPage, `/assets/${ID}`, fetch, {}, true).then((m) => ({ ...m, writes }));
};

const settle = async () => {
  for (let i = 0; i < 4; i++) await flushPromises();
};

it('shows the latest value in display money without changing the valuation', async () => {
  const hidden = amountsSwitch();
  const { wrapper } = await mountAsset();
  await settle();
  const converted = () => wrapper.find('[data-testid="asset-equivalent"]');
  const native = () => wrapper.get('[data-testid="asset-price"]').text().replace(/\s/g, '');
  expect(native()).toContain('30000,00');
  expect(converted().text().replace(/\s/g, '')).toMatch(/≈.*€.*25862,07.*17.*сент/);
  hidden.value = true;
  await settle();
  expect(converted().exists()).toBe(false);
  hidden.value = false;
  useDisplayCurrency().set('USD');
  await settle();
  expect(converted().exists()).toBe(false);
  expect(native()).toContain('30000,00');
  useDisplayCurrency().set('EUR');
  wrapper.unmount();
});

it('formats both the difference and original price in the purchase comparison', async () => {
  const { wrapper } = await mountAt(
    AssetPage,
    `/assets/${ID}`,
    apiOf((p) => (p === '/assets' ? json([assetDto({ purchasePrice: '32100' })]) : undefined)),
    {},
    true,
  );
  await settle();
  expect(wrapper.text().replace(/\s/g, ' ')).toContain(
    'На $ 2 100,00 дешевле, чем при покупке за $ 32 100,00',
  );
  wrapper.unmount();
});

describe('deleting an asset', () => {
  it('is a button, and asks first, saying the valuations go out of sight', async () => {
    const { wrapper, writes } = await mountAsset();
    await settle();

    const open = wrapper.get('[data-testid="asset-delete"]');
    expect(open.element.tagName).toBe('BUTTON');
    expect(open.text()).toBe('Удалить актив');
    await open.trigger('click');
    await flushPromises();

    const dialog = body().get('[role="alertdialog"]');
    expect(dialog.text()).toContain('Удалить «BMW 530e»?');
    expect(dialog.text()).toContain('Историю оценок');
    expect(writes).toEqual([]);
    wrapper.unmount();
  });

  it('sends nothing when the confirmation is cancelled', async () => {
    const { wrapper, writes, router } = await mountAsset();
    await settle();
    await wrapper.get('[data-testid="asset-delete"]').trigger('click');
    await flushPromises();
    await body().get('[data-testid="asset-delete-cancel"]').trigger('click');
    await settle();

    expect(writes).toEqual([]);
    expect(router.currentRoute.value.fullPath).toBe(`/assets/${ID}`);
    wrapper.unmount();
  });

  it('archives rather than deletes, and goes back to the assets list', async () => {
    const { wrapper, writes, router } = await mountAsset();
    await settle();
    await wrapper.get('[data-testid="asset-delete"]').trigger('click');
    await flushPromises();
    await body().get('[data-testid="asset-delete-confirm"]').trigger('click');
    await settle();

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: 'PATCH', path: `/assets/${ID}` });
    expect(writes[0]?.body).toHaveProperty('archivedAt');
    expect(router.currentRoute.value.fullPath).toBe('/goals?tab=assets');
    wrapper.unmount();
  });

  it('stays put and says so when the server refuses', async () => {
    toast.error.mockClear();
    const { wrapper, router } = await mountAsset(true);
    await settle();
    await wrapper.get('[data-testid="asset-delete"]').trigger('click');
    await flushPromises();
    await body().get('[data-testid="asset-delete-confirm"]').trigger('click');
    await settle();

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.fullPath).toBe(`/assets/${ID}`);
    expect(wrapper.find('[data-testid="asset-price"]').exists()).toBe(true);
    wrapper.unmount();
  });

  /* Named once, in one place: in the bar if it fits there, on the page if it does not. */
  it.each([
    ['Everyday', 'Everyday', true],
    ['Savings for travel and repairs', ru.assets.detailTitle, false],
  ])('writes «%s» whole, in the bar or on the page', async (name, inBar, hidden) => {
    const { wrapper } = await mountAt(
      AssetPage,
      `/assets/${ID}`,
      apiOf((p) => (p === '/assets' ? json([assetDto({ name })]) : undefined)),
      {},
      true,
    );
    await flushPromises();
    await flushPromises();
    expect(wrapper.get('[data-testid="page-title"]').text()).toBe(inBar);
    const heading = wrapper.get('main h1');
    expect(heading.text()).toBe(name);
    expect(heading.classes().includes('sr-only')).toBe(hidden);
    wrapper.unmount();
  });
});

it('says that an asset deleted meanwhile takes no worth', async () => {
  const { wrapper } = await mountAt(
    AssetPage,
    `/assets/${ID}`,
    apiOf((p, init) => {
      if (init?.method === 'POST') return json({ code: 'asset_gone', message: '' }, 404);
      if (p === '/assets') return json([assetDto()]);
      return p === `/assets/${ID}/valuations` ? json([]) : undefined;
    }),
    {},
    true,
  );
  await settle();
  await wrapper.get('[data-testid="asset-revalue"]').trigger('click');
  await settle();
  await body().get('[data-slot="quick-action-amount"] input').setValue('31000');
  await body().get('[data-slot="quick-action-confirm"]').trigger('click');
  await settle();
  const said = toast.error.mock.calls.map(([words]) => (words as () => string)());
  expect(said).toEqual([ru.assets.gone]);
  wrapper.unmount();
});

describe('deleting on the screen of an asset', () => {
  const V = ['55555555-5555-4555-8555-555555555551', '55555555-5555-4555-8555-555555555552'];
  const open = async (over: object = {}, count = 2, answered?: () => Promise<void>) => {
    const writes: string[] = [];
    const rows = [
      { id: V[0], assetId: ID, value: '30000', valuedOn: '2025-09-01' },
      { id: V[1], assetId: ID, value: '32000', valuedOn: '2025-01-15' },
    ].slice(0, count);
    const mounted = await mountAt(
      AssetPage,
      `/assets/${ID}`,
      apiOf((p, init) => {
        if (init?.method && init.method !== 'GET') {
          writes.push(`${init.method} ${p}`);
          const gone = () => new Response(null, { status: 204 });
          return answered ? answered().then(gone) : gone();
        }
        if (p === '/assets') return json([assetDto(over)]);
        if (p === `/assets/${ID}/valuations`) return json(rows);
        return undefined;
      }),
    );
    await settle();
    return { ...mounted, writes };
  };

  it('begins with a safe action and ends with the delete', async () => {
    const { wrapper } = await mountAsset();
    await settle();
    const buttons = wrapper.findAll('button').map((b) => b.attributes('data-testid'));
    expect(buttons.filter((id) => id?.startsWith('asset-revalue'))).toEqual(['asset-revalue']);
    expect(
      wrapper.get('[data-testid="asset-price"]').find('[data-slot="amount-integer"]').exists(),
    ).toBe(true);
    expect(wrapper.findAll('main a, main button')[0]?.attributes('data-testid')).toBe(
      'asset-edit-link',
    );
    expect(wrapper.findAll('main button').at(-1)?.attributes('data-testid')).toBe('asset-delete');
    wrapper.unmount();
  });

  it.each([
    [{}, '«Всего денег» станет меньше'],
    [{ countsInTotal: false }, '«Всего денег» не изменится'],
    [{ value: null, valuedOn: null }, '«Всего денег» не изменится'],
  ])('says what goes with an asset that is %j', async (over, words) => {
    const { wrapper, writes } = await open(over);
    await wrapper.get('[data-testid="asset-delete"]').trigger('click');
    await flushPromises();
    expect(body().get('[role="alertdialog"]').text()).toContain(words);
    await body().get('[data-testid="asset-delete-cancel"]').trigger('click');
    await settle();
    expect(writes).toEqual([]);
    wrapper.unmount();
  });

  it('asks before it drops a valuation, and keeps it when told to', async () => {
    const { wrapper, writes } = await open();
    const says = async (id: string) => {
      await wrapper.get(`[data-testid="valuation-remove-${id}"]`).trigger('click');
      await flushPromises();
      return body().get('[role="alertdialog"]').text();
    };
    expect(await says(V[1]!)).toContain('Стоимость актива не изменится');
    await body().get('[data-testid="valuation-remove-cancel"]').trigger('click');
    await settle();
    expect(writes).toEqual([]);
    expect(body().find('[role="alertdialog"]').exists()).toBe(false);

    const latest = await says(V[0]!);
    expect(latest).toContain('Удалить оценку от 1 сентября 2025?');
    expect(latest).toContain('Стоимостью актива снова станет оценка от 15 января 2025');
    await body().get('[data-testid="valuation-remove-confirm"]').trigger('click');
    await settle();
    expect(writes).toEqual([expect.stringContaining(`${V[0]}`)]);
    wrapper.unmount();
  });

  it('shows the wait at the valuation that goes, and at no other', async () => {
    let answer = () => {};
    const { wrapper } = await open({}, 2, () => new Promise<void>((done) => (answer = done)));
    const of = (id: string) => wrapper.get(`[data-testid="valuation-remove-${id}"]`);
    await of(V[1]!).trigger('click');
    await flushPromises();
    await body().get('[data-testid="valuation-remove-confirm"]').trigger('click');
    await settle();
    expect(of(V[1]!).attributes('aria-busy')).toBe('true');
    expect(of(V[1]!).attributes('disabled')).toBeUndefined();
    expect(of(V[0]!).attributes('aria-busy')).toBeUndefined();
    expect(of(V[0]!).attributes('disabled')).toBeDefined();
    answer();
    await settle();
    wrapper.unmount();
  });

  it('says an asset is left without a value when its only valuation goes', async () => {
    const { wrapper } = await open({}, 1);
    await wrapper.get(`[data-testid="valuation-remove-${V[0]}"]`).trigger('click');
    await flushPromises();
    expect(body().get('[role="alertdialog"]').text()).toContain('Актив останется без оценки');
    wrapper.unmount();
  });
});

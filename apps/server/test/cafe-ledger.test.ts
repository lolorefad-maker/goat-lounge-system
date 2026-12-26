import { afterAll, beforeAll, expect, it } from 'vitest';
import { createHarness, type Json } from './harness';

/** Every way a drink is sold ends up in the day's ledger, and what left the stock equals what the ledger shows. */
let h: Awaited<ReturnType<typeof createHarness>>;
beforeAll(async () => {
  h = await createHarness('2026-09-25T15:00:00Z');
}, 60_000);
afterAll(async () => {
  await h?.close();
});

it('devices, counter, cancelled items, forgotten devices, a transfer and the day end all agree', async () => {
  const c = h.tokens.cashier;
  const m = h.tokens.manager;
  const get = async (url: string) => (await h.api('GET', url, undefined, m)).json;
  const ok = async (method: 'POST', url: string, body: unknown, token = c) => {
    const r = await h.api(method, url, body, token);
    expect(r.status, `${url} ${JSON.stringify(r.json)}`).toBe(200);
    return r.json;
  };
  const stock0: Json[] = await get('/api/stock');
  const tracked = stock0.filter((p) => p.trackStock).slice(0, 12);
  expect(tracked.length).toBeGreaterThan(3);
  const at = (i: number) => tracked[i % tracked.length]!;
  const sold = new Map<string, number>();
  const count = (p: Json, n: number) => sold.set(p.id, (sold.get(p.id) ?? 0) + n);

  const stations: Json[] = (await h.floor()).stations;
  const start = async (i: number, items: Json[] = []) => (await ok('POST', '/api/sessions', { stationId: stations[i]!.id, mode: stations[i]!.modes[0], kind: 'open', items })).id as string;
  const bill = (id: string) => get(`/api/sessions/${id}/bill`);
  const pay = async (id: string) => {
    const b = await bill(id);
    await ok('POST', `/api/sessions/${id}/checkout`, { payments: b.totals.due ? [{ method: 'cash', amount: b.totals.due }] : [], expectedTotal: b.totals.total });
  };

  // Taken with the start, added later in several goes (the same drink twice), one item cancelled.
  const a = await start(0, [{ productId: at(0).id, qty: 2 }]);
  h.advance(20);
  await ok('POST', '/api/orders', { sessionId: a, items: [{ productId: at(0).id, qty: 1 }, { productId: at(1).id, qty: 3 }] });
  await ok('POST', '/api/orders', { sessionId: a, items: [{ productId: at(2).id, qty: 1 }] });
  const last = (await bill(a)).items.find((i: Json) => i.productId === at(2).id);
  await ok('POST', `/api/order-items/${last.id}/void`, { reason: 'mistake' }, m);
  count(at(0), 3);
  count(at(1), 3);
  // Moved to another device: its drinks go with it.
  await ok('POST', `/api/sessions/${a}/action`, { type: 'transfer', stationId: stations[1]!.id });
  h.advance(20);
  await pay(a);

  // Forgotten: nothing sold.
  const f = await start(2, [{ productId: at(3).id, qty: 4 }]);
  await ok('POST', `/api/sessions/${f}/void`, { reason: 'left', withItems: true }, m);

  // One sale at the counter for each product.
  for (const p of tracked) {
    await ok('POST', '/api/counter/sale', { items: [{ productId: p.id, qty: 1 }], payments: [{ method: 'cash', amount: p.price }], expectedTotal: p.price });
    count(p, 1);
  }

  const check = async (rep: Json, day: string, sales: Map<string, number>) => {
    expect(Object.fromEntries(rep.products.map((p: Json) => [p.productId, p.qty]))).toEqual(Object.fromEntries(sales));
    const money = [...sales].reduce((s, [id, n]) => s + n * tracked.find((p) => p.id === id)!.price, 0);
    expect(rep.revenue.items).toBe(money);
    const log: Json[] = await get(`/api/reports/sessions?day=${day}`);
    expect(log.reduce((s, r) => s + r.itemsTotal, 0)).toBe(money);
  };

  // Still playing: its drinks are on the floor by name, and in the ledger once it is paid.
  const late = await start(3, [{ productId: at(1).id, qty: 2 }]);
  const open = (await h.floor()).sessions.find((s: Json) => s.id === late);
  expect(open.items).toEqual([{ name: at(1).name, qty: 2, amount: 2 * at(1).price }]);
  const day1 = await get('/api/reports/day');
  await check(day1, day1.day, sold);

  await ok('POST', '/api/days/close', {}, m);
  await check(await get(`/api/reports/day?day=${day1.day}`), day1.day, sold);
  await pay(late);
  const day2 = await get('/api/reports/day');
  await check(day2, day2.day, new Map([[at(1).id, 2]]));

  count(at(1), 2);
  const now: Json[] = await get('/api/stock');
  for (const p of tracked) expect(p.stockQty - now.find((x) => x.id === p.id)!.stockQty, p.name).toBe(sold.get(p.id) ?? 0);
});

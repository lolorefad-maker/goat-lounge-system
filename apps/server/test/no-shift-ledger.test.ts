import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Json } from './harness';

/**
 * GOAT runs without a shift screen: nobody opens or closes a shift. Money is taken straight away,
 * the ledger shows it, an entry can be deleted, the day is ended from the ledger (no cash count),
 * and the owner can start the ledger from zero.
 */
let h: Awaited<ReturnType<typeof createHarness>>;
let station: (name: string) => Json;

beforeAll(async () => {
  h = await createHarness('2026-09-25T15:00:00Z');
  const floor = await h.floor();
  station = (name) => floor.stations.find((s: Json) => s.name === name);
}, 60_000);
afterAll(async () => {
  await h?.close();
});

const cashier = () => h.tokens.cashier;
const manager = () => h.tokens.manager;
const start = (name: string, body: Json = {}) => h.api('POST', '/api/sessions', { stationId: station(name).id, mode: 'single', kind: 'open', ...body }, cashier());
const pay = async (id: string) => {
  const due = (await h.api('GET', `/api/sessions/${id}/bill`, undefined, cashier())).json.totals.due;
  return h.api('POST', `/api/sessions/${id}/checkout`, { payments: due > 0 ? [{ method: 'cash', amount: due }] : [] }, cashier());
};
const report = async (day?: string) => (await h.api('GET', `/api/reports/day${day ? `?day=${day}` : ''}`, undefined, manager())).json;
const log = async (day: string) => (await h.api('GET', `/api/reports/sessions?day=${day}`, undefined, manager())).json as Json[];

describe('ledger without shifts', () => {
  it('takes money with no shift opened, and the ledger shows it', async () => {
    expect((await h.floor()).shift).toBeNull();
    const prepaid = await start('PS-01', { prepaid: { amount: 1000, method: 'cash' } });
    expect(prepaid.status).toBe(200);
    h.advance(60);
    expect((await pay(prepaid.json.id)).status).toBe(200);
    const s2 = await start('PS-02');
    h.advance(60);
    expect((await pay(s2.json.id)).status).toBe(200);

    const r = await report();
    expect(r.revenue.bills).toBe(2);
    expect(r.revenue.total).toBeGreaterThan(0);
    expect(r.payments.byMethod.cash).toBe(r.revenue.total);
    expect(await log(r.day)).toHaveLength(2);
  });

  it('deleting an entry takes it out of the ledger and gives its money back', async () => {
    const r = await report();
    const rows = await log(r.day);
    const before = r.revenue.total;
    const del = await h.api('POST', `/api/bills/${rows[0].billId}/void`, { reason: 'خطأ' }, manager());
    expect(del.status).toBe(200);
    const after = await report();
    expect(after.revenue.total).toBe(before - rows[0].total);
    expect(after.payments.net).toBe(before - rows[0].total);
    expect(await log(r.day)).toHaveLength(1);
  });

  it('ends the day from the ledger with no cash count, and the next day starts at zero', async () => {
    const day = (await report()).day;
    const end = await h.api('POST', '/api/days/close', {}, manager());
    expect(end.status).toBe(200);
    expect(end.json.day).toBe(day);
    const closed = await report(day);
    expect(closed.status).toBe('closed');
    expect(closed.revenue.bills).toBe(1);
    const fresh = await report();
    expect(fresh.day).not.toBe(day);
    expect(fresh.revenue.total).toBe(0);
    expect((await h.floor()).shift).toBeNull();

    // A paid entry of the closed day can still be deleted; its saved report is rebuilt.
    const [row] = await log(day);
    expect((await h.api('POST', `/api/bills/${row.billId}/void`, { reason: 'خطأ' }, manager())).status).toBe(200);
    expect((await report(day)).revenue.total).toBe(0);
    expect(await log(day)).toHaveLength(0);

    // Money on the new day works straight away.
    const s = await start('PS-03');
    h.advance(30);
    expect((await pay(s.json.id)).status).toBe(200);
    expect((await report()).revenue.bills).toBe(1);
  });

  it('the owner starts the ledger from zero', async () => {
    expect((await h.api('POST', '/api/ledger/reset', { confirm: true }, manager())).json.code).toBe('owner_only');
    expect((await h.api('POST', '/api/ledger/reset', { confirm: true }, h.tokens.owner)).status).toBe(200);
    const days = (await h.api('GET', '/api/days', undefined, manager())).json as Json[];
    expect(days).toHaveLength(1);
    const r = await report();
    expect(r.revenue.total).toBe(0);
    expect(await log(r.day)).toHaveLength(0);
    const s = await start('PS-04');
    h.advance(30);
    expect((await pay(s.json.id)).status).toBe(200);
    expect((await report()).revenue.bills).toBe(1);
  });
});

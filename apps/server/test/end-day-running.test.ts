import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Json } from './harness';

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
const report = async (day?: string) => (await h.api('GET', `/api/reports/day${day ? `?day=${day}` : ''}`, undefined, h.tokens.manager)).json;

describe('end the day with a device still playing', () => {
  it('the device keeps playing, nothing is lost or counted twice, and the next day carries on', async () => {
    const s = await h.api('POST', '/api/sessions', { stationId: station('PS-01').id, mode: 'single', kind: 'open' }, h.tokens.cashier);
    h.advance(60);
    const day1 = (await report()).day;
    expect((await h.api('POST', '/api/days/close', {}, h.tokens.manager)).status).toBe(200);
    const floor = await h.floor();
    expect(floor.sessions.find((x: Json) => x.id === s.json.id)?.status).toBe('running');
    h.advance(60);
    const bill = (await h.api('GET', `/api/sessions/${s.json.id}/bill`, undefined, h.tokens.cashier)).json;
    const paid = await h.api('POST', `/api/sessions/${s.json.id}/checkout`, { payments: [{ method: 'cash', amount: bill.totals.due }] }, h.tokens.cashier);
    expect(paid.status).toBe(200);
    const d1 = await report(day1);
    const d2 = await report();
    expect(d2.day).not.toBe(day1);
    // Every fils of the bill appears once across the two days.
    console.log('DAY1', d1.revenue.total, 'DAY2', d2.revenue.total, 'BILL', bill.totals.total, 'CASH2', d2.payments.byMethod.cash);
    expect(d1.revenue.total + d2.revenue.total).toBe(bill.totals.total);
    expect(d2.payments.byMethod.cash).toBe(bill.totals.due);
  });
});

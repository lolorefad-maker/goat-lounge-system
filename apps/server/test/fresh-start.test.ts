import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Json } from './harness';

/**
 * The owner's "start from zero" on a live shop with devices still playing: every playing or
 * unpaid device is removed (end + void, no bill), the ledger is reset, and the next shift and
 * day work normally from zero.
 */
let h: Awaited<ReturnType<typeof createHarness>>;
let station: (name: string) => Json;

beforeAll(async () => {
  h = await createHarness('2026-09-25T15:00:00Z');
  await h.api('POST', '/api/shifts/open', { openingFloat: 5000 }, h.tokens.cashier);
  const floor = await h.floor();
  station = (name) => floor.stations.find((s: Json) => s.name === name);
}, 60_000);
afterAll(async () => {
  await h?.close();
});

const cashier = () => h.tokens.cashier;
const owner = () => h.tokens.owner;
const start = (name: string) => h.api('POST', '/api/sessions', { stationId: station(name).id, mode: 'single', kind: 'open' }, cashier());
const pay = async (id: string) => {
  const due = (await h.api('GET', `/api/sessions/${id}/bill`, undefined, cashier())).json.totals.due;
  return h.api('POST', `/api/sessions/${id}/checkout`, { payments: due > 0 ? [{ method: 'cash', amount: due }] : [] }, cashier());
};

describe('fresh start with devices playing', () => {
  it('removes every open device, resets the ledger, and the next shift starts at zero', async () => {
    // Some history plus devices still open (one playing, one ended but unpaid).
    const paid = await start('PS-01');
    h.advance(60);
    expect((await pay(paid.json.id)).status).toBe(200);
    const playing = await start('PS-02');
    const unpaid = await start('PS-03');
    h.advance(30);
    await h.api('POST', `/api/sessions/${unpaid.json.id}/action`, { type: 'end' }, cashier());

    // 1) Remove the open devices, owner, no bill.
    for (const s of (await h.floor()).sessions as Json[]) {
      if (s.status === 'running') expect((await h.api('POST', `/api/sessions/${s.id}/action`, { type: 'end' }, owner())).status).toBe(200);
      expect((await h.api('POST', `/api/sessions/${s.id}/void`, { reason: 'بداية من الصفر' }, owner())).status).toBe(200);
    }
    expect((await h.floor()).sessions).toEqual([]);
    expect(playing.status).toBe(200);

    // 2) Reset the ledger.
    expect((await h.api('POST', '/api/ledger/reset', { confirm: true }, owner())).status).toBe(200);
    const after = await h.floor();
    expect(after.shift).toBeNull();
    const days = (await h.api('GET', '/api/days', undefined, h.tokens.manager)).json as Json[];
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ status: 'open' });
    const today = (await h.api('GET', '/api/reports/day', undefined, h.tokens.manager)).json;
    expect(JSON.stringify(today.totals ?? today)).not.toMatch(/"total":[1-9]/);

    // 3) A normal shift afterwards: open, play, pay, close with the right cash.
    expect((await h.api('POST', '/api/shifts/open', { openingFloat: 0 }, cashier())).status).toBe(200);
    const next = await start('PS-01');
    h.advance(60);
    expect((await pay(next.json.id)).status).toBe(200);
    const shift = (await h.api('GET', '/api/shifts/current', undefined, cashier())).json.shift;
    const expected = shift.expectedCash ?? shift.summary?.expectedCash;
    const closed = await h.api('POST', '/api/shifts/close', { countedCash: expected }, cashier());
    expect(closed.status).toBe(200);
    expect((await h.floor()).shift).toBeNull();
  });
});

describe('who is working: open devices under each name', () => {
  it('counts the devices each person has playing, 0 for someone with none', async () => {
    const list = async () => (await h.api('GET', `/api/auth/staff?branchId=${h.branchId}`)).json as Json[];
    const of = async (role: string) => (await list()).find((u) => u.role === role).openDevices;
    const base = await of('cashier');
    const a = await start('PS-04');
    const b = await start('PS-05');
    expect(await of('cashier')).toBe(base + 2);
    expect(await of('waiter')).toBe(0);
    await h.api('POST', `/api/sessions/${a.json.id}/action`, { type: 'end' }, h.tokens.cashier);
    expect(await of('cashier')).toBe(base + 1);
    expect(b.status).toBe(200);
  });
});

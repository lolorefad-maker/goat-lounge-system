import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Json } from './harness';

/** Owner's rules of 2026-12-22: pay or cancel, VIP typed on the floor, 3 Hands. */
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
const start = async (name: string, mode = 'single') => h.api('POST', '/api/sessions', { stationId: station(name).id, mode, kind: 'open' }, h.tokens.cashier);
const bill = async (id: string, at?: number) => (await h.api('GET', `/api/sessions/${id}/bill${at ? `?at=${at}` : ''}`, undefined, h.tokens.cashier)).json;
const onFloor = async (id: string) => (await h.floor()).sessions.find((s: Json) => s.id === id);

describe('pay or cancel', () => {
  it('a device cannot be ended without paying', async () => {
    const s = (await start('PS-01')).json.id;
    h.advance(30);
    expect((await h.api('POST', `/api/sessions/${s}/action`, { type: 'end' }, h.tokens.cashier)).json.code).toBe('pay_or_cancel');
    expect((await onFloor(s)).status).toBe('running');

    // The pay window keeps the amount it opened with, even if the customer takes 5 minutes to pay.
    const at = h.now();
    const shown = await bill(s, at);
    h.advance(5);
    expect((await bill(s, at)).totals.total).toBe(shown.totals.total);
    const paid = await h.api('POST', `/api/sessions/${s}/checkout`, { at, payments: [{ method: 'cash', amount: shown.totals.due }], expectedTotal: shown.totals.total }, h.tokens.cashier);
    expect(paid.status).toBe(200);
    expect(await onFloor(s)).toBeUndefined();

    // Forgotten open for longer than 10 minutes: the clock counts again.
    const s2 = (await start('PS-01')).json.id;
    h.advance(30);
    const old = h.now();
    const before = await bill(s2, old);
    h.advance(11);
    expect((await bill(s2, old)).totals.total).toBeGreaterThan(before.totals.total);
    await h.api('POST', `/api/sessions/${s2}/void`, { reason: 'تنظيف' }, h.tokens.manager);
  });

  it('cancelling also cancels its drinks and returns them to the stock; the cashier needs the manager', async () => {
    const s = (await start('PS-02')).json.id;
    const pepsi = async () => (await h.api('GET', '/api/stock', undefined, h.tokens.manager)).json.find((p: Json) => p.name === 'بيبسي');
    const p = await pepsi();
    await h.api('POST', '/api/orders', { sessionId: s, items: [{ productId: p.id, qty: 2 }] }, h.tokens.cashier);
    expect((await pepsi()).stockQty).toBe(p.stockQty - 2);
    expect((await h.api('POST', `/api/sessions/${s}/void`, { reason: 'ما دفع' }, h.tokens.manager)).json.code).toBe('session_has_charges');
    expect((await h.api('POST', `/api/sessions/${s}/void`, { reason: 'ما دفع', withItems: true }, h.tokens.cashier)).json.code).toBe('approval_required');
    expect((await h.api('POST', `/api/sessions/${s}/void`, { reason: 'ما دفع', withItems: true, approvalPin: h.pin('manager') }, h.tokens.cashier)).status).toBe(200);
    expect((await pepsi()).stockQty).toBe(p.stockQty);
    expect(await onFloor(s)).toBeUndefined();
  });

  it('never when money was taken on it', async () => {
    const s = (await start('PS-02')).json.id;
    h.advance(10);
    await h.api('POST', `/api/sessions/${s}/payments`, { method: 'cash', amount: 500 }, h.tokens.cashier);
    expect((await h.api('POST', `/api/sessions/${s}/void`, { reason: 'ما دفع', withItems: true }, h.tokens.manager)).json.code).toBe('session_has_charges');
  });
});

describe('VIP typed on the floor', () => {
  const row = async (n: string) => (await h.floor()).stations.find((x: Json) => x.name === n);
  const name = (st: string, n: string, token = h.tokens.cashier) => h.api('POST', `/api/stations/${station(st).id}/name`, { name: n }, token);

  it('changes the price of a device someone is on, and back', async () => {
    // The device has its own price, as the shop sets them.
    await h.api('POST', '/api/settings/rules', { name: 'PS-05', priority: 10, active: true, match: { stationIds: [station('PS-05').id], modes: ['single'] }, effect: { kind: 'rate', perHour: 1500 } }, h.tokens.owner);
    const s = (await start('PS-05')).json.id;
    h.advance(60);
    expect((await bill(s)).time.total).toBe(1500);
    const r = await name('PS-05', 'vip 2');
    expect(r.json.priceAs).toBe(station('VIP-2').id);
    expect((await bill(s)).time.total).toBe(4000);
    expect((await name('PS-05', 'جهاز 5')).json.priceAs).toBeNull();
    expect((await bill(s)).time.total).toBe(1500);
    await h.api('POST', `/api/sessions/${s}/void`, { reason: 'تنظيف' }, h.tokens.manager);
  });

  it('typed before starting: VIP from the first minute, kept by a pause, dropped on another device', async () => {
    await name('PS-06', 'في اي بي');
    expect((await h.floor()).stations.find((x: Json) => x.name === 'PS-06').priceAs).toBe(station('VIP-1').id);
    const s = (await start('PS-06')).json.id;
    const act = (body: Json) => h.api('POST', `/api/sessions/${s}/action`, body, h.tokens.cashier);
    await act({ type: 'pause' });
    await act({ type: 'resume' });
    h.advance(60);
    expect((await bill(s)).time.total).toBe(4000);
    await act({ type: 'transfer', stationId: station('PS-07').id });
    h.advance(60);
    expect((await bill(s)).time.total).toBe(6000);
    await h.api('POST', `/api/sessions/${s}/void`, { reason: 'تنظيف' }, h.tokens.manager);
  });

  it('no row is reserved: a VIP or VR device is a regular one until its name says otherwise', async () => {
    for (const n of ['VIP-3', 'VR-1']) {
      expect(await row(n)).toMatchObject({ kind: 'regular', type: 'ps5', tier: 'regular', modes: ['single', 'multi'], priceAs: station('PS-01').id });
      const s = (await start(n)).json.id;
      h.advance(60);
      const cost = async (typed: string) => {
        expect((await name(n, typed)).status).toBe(200);
        return (await bill(s)).time.total;
      };
      expect((await bill(s)).time.total).toBe(2000);
      expect(await cost('في اي بي')).toBe(4000);
      expect(await row(n)).toMatchObject({ kind: 'vip', type: 'ps5' });
      expect(await cost('جهاز 13')).toBe(2000);
      expect(await cost('في ار')).toBe(8000);
      expect(await row(n)).toMatchObject({ kind: 'vr', type: 'vr', modes: ['standard'] });
      expect(await cost('')).toBe(2000);
      await h.api('POST', `/api/sessions/${s}/void`, { reason: 'تنظيف' }, h.tokens.manager);
    }
  });

  it('a regular device typed VR plays and costs as a VR one', async () => {
    expect((await name('PS-08', 'VR 2')).json.kind).toBe('vr');
    expect((await start('PS-08')).json.code).toBe('invalid_mode');
    const s = (await start('PS-08', 'standard')).json.id;
    h.advance(60);
    expect((await bill(s)).time.total).toBe(8000);
    await h.api('POST', `/api/sessions/${s}/void`, { reason: 'تنظيف' }, h.tokens.manager);
    await name('PS-08', '');
    expect((await row('PS-08')).kind).toBe('regular');
  });

  it('a new device is regular, and changing its class in the settings drops what was typed', async () => {
    const body = { name: 'جهاز 17', type: 'ps5', tier: 'regular', zone: 'الصالة', modes: ['single', 'multi'], sort: 16 };
    const id = (await h.api('POST', '/api/settings/stations', body, h.tokens.owner)).json.id;
    expect(await row('جهاز 17')).toMatchObject({ kind: 'regular', priceAs: null });
    await h.api('POST', `/api/stations/${id}/name`, { name: 'VIP' }, h.tokens.cashier);
    expect((await row('جهاز 17')).kind).toBe('vip');
    await h.api('PATCH', `/api/settings/stations/${id}`, { ...body, tier: 'vip' }, h.tokens.owner);
    expect(await row('جهاز 17')).toMatchObject({ kind: 'regular', own: { tier: 'vip' } });
    await h.api('DELETE', `/api/settings/stations/${id}`, undefined, h.tokens.owner);
  });

  it('the bill, the ledger and the day report call the device by the name typed on it', async () => {
    const pay = async (id: string) => {
      const b = await bill(id);
      expect(b).toHaveProperty('totals');
      const { due } = b.totals;
      expect((await h.api('POST', `/api/sessions/${id}/checkout`, { payments: [{ method: 'cash', amount: due }] }, h.tokens.cashier)).status).toBe(200);
    };
    await name('VIP-2', 'جهاز 12 أحمد');
    const typed = (await start('VIP-2')).json.id;
    await name('VIP-4', '');
    const blank = (await start('VIP-4')).json.id;
    const moved = (await start('PS-04')).json.id;
    const late = (await start('PS-10')).json.id;
    h.advance(60);
    await name('PS-10', 'في اي بي سامي'); // typed while playing
    await name('VR-2', 'الكبير');
    await h.api('POST', `/api/sessions/${moved}/action`, { type: 'transfer', stationId: station('VR-2').id }, h.tokens.cashier);
    const live = (await h.floor()).sessions;
    expect(live.find((x: Json) => x.id === late).deviceName).toBe('في اي بي سامي');
    for (const s of [typed, blank, moved, late]) await pay(s);

    const { day } = await h.floor();
    const log = (await h.api('GET', `/api/reports/sessions?day=${day}`, undefined, h.tokens.manager)).json;
    const names = (log.rows ?? log).map((x: Json) => x.stationName);
    expect(names).toEqual(expect.arrayContaining(['جهاز 12 أحمد', 'جهاز 14', 'الكبير', 'في اي بي سامي']));
    expect(names.some((n: string) => /^(VIP|VR)-/.test(n))).toBe(false);
    for (const n of ['VIP-2', 'PS-10', 'VR-2']) await name(n, '');
  });

  it('ends with the day, but not for whoever is still playing', async () => {
    const s = (await start('PS-06')).json.id;
    h.advance(60);
    expect((await h.api('POST', '/api/days/close', {}, h.tokens.manager)).status).toBe(200);
    expect((await row('PS-06')).kind).toBe('vip');
    expect((await bill(s)).time.total).toBe(4000);
    await h.api('POST', `/api/sessions/${s}/void`, { reason: 'تنظيف' }, h.tokens.manager);
    expect(await row('PS-06')).toMatchObject({ kind: 'regular', priceAs: null });
  });
});

it('3 Hands and GTA 6 can be played on any 2/4 Hands device', async () => {
  const s = (await start('PS-09', 'triple')).json.id;
  h.advance(60);
  expect((await bill(s)).time.total).toBe(2500); // between 2.000 and 3.000
  expect((await h.api('POST', `/api/sessions/${s}/action`, { type: 'mode', mode: 'gta6' }, h.tokens.cashier)).status).toBe(200);
  await h.api('POST', `/api/stations/${station('VR-1').id}/name`, { name: 'VR' }, h.tokens.cashier);
  expect((await h.api('POST', '/api/sessions', { stationId: station('VR-1').id, mode: 'triple', kind: 'open' }, h.tokens.cashier)).json.code).toBe('invalid_mode');
});

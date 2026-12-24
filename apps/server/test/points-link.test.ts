import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, type Json } from './harness';

const KEY = 'link-key-for-tests-0123456789';
let h: Awaited<ReturnType<typeof createHarness>>;

beforeAll(async () => {
  h = await createHarness('2026-09-25T15:00:00Z', { pointsLinkKey: KEY });
  await h.api('POST', '/api/shifts/open', { openingFloat: 0 }, h.tokens.cashier);
}, 60_000);
afterAll(async () => {
  await h?.close();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const link = async (method: 'GET' | 'POST', url: string, body?: unknown, key: string | null = KEY) => {
  const res = await h.app.inject({ method, url, payload: body as Record<string, unknown> | undefined, headers: key ? { 'x-link-key': key } : {} });
  return { status: res.statusCode, json: res.body ? (JSON.parse(res.body) as Json) : null };
};
const station = async (name: string) => (await h.floor()).stations.find((s: Json) => s.name === name);

describe('points site link', () => {
  it('needs the shared key', async () => {
    expect((await link('GET', '/api/points-link/stations', undefined, null)).status).toBe(404);
    expect((await link('GET', '/api/points-link/stations', undefined, 'wrong-key-wrong-key-wrong-key')).status).toBe(401);
    const ok = await link('GET', '/api/points-link/stations');
    expect(ok.status).toBe(200);
    expect(ok.json.stations.length).toBeGreaterThan(0);
  });

  it('a check-in puts the number on the playing device, live, and paying sends the hours for points', async () => {
    const st = await station('VIP-1');
    const idle = await link('POST', '/api/points-link/checkin', { phone: '0791112222', name: 'كريم', stationId: st.id });
    expect(idle.status).toBeGreaterThanOrEqual(400);
    expect(idle.json.code ?? idle.json.error).toBe('station_idle');

    const s = await h.api('POST', '/api/sessions', { stationId: st.id, mode: 'single', kind: 'open' }, h.tokens.cashier);
    expect(s.status).toBe(200);
    const before = h.published.length;
    const r = await link('POST', '/api/points-link/checkin', { phone: '0791112222', name: 'كريم', stationId: st.id });
    expect(r.status).toBe(200);
    expect(r.json.station).toBe('جهاز 11');
    const evt = h.published.slice(before).find((e) => e.type === 'session.customer_set');
    expect(evt?.payload).toMatchObject({ via: 'points', phone: '962791112222', stationName: 'جهاز 11' });
    const floor = await h.floor();
    const live = floor.sessions.find((x: Json) => x.id === s.json.id);
    expect(live.customer).toMatchObject({ phone: '962791112222', name: 'كريم' });

    const calls: Json[] = [];
    vi.stubGlobal('fetch', async (url: string, init: Json) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response('{}', { status: 200 });
    });
    h.advance(90);
    const due = ((await h.api('GET', `/api/sessions/${s.json.id}/bill`, undefined, h.tokens.cashier)).json as Json).totals.due;
    const paid = await h.api('POST', `/api/sessions/${s.json.id}/checkout`, { payments: [{ method: 'cash', amount: due }] }, h.tokens.cashier);
    expect(paid.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://points.test/api/link/earn');
    expect(calls[0].headers['x-link-key']).toBe(KEY);
    expect(calls[0].body).toMatchObject({ phone: '962791112222', name: 'كريم', minutes: 90, ref: s.json.id, station: 'جهاز 11' });
  });
});

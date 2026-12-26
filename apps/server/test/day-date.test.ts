import { afterAll, beforeAll, expect, it } from 'vitest';
import { createHarness, type Json } from './harness';

/** The shop ends its night after midnight; the day that opens is the calendar's (Amman, UTC+3). */
let h: Awaited<ReturnType<typeof createHarness>>;
beforeAll(async () => {
  h = await createHarness('2026-12-24T15:00:00Z'); // Thursday 6 pm
}, 60_000);
afterAll(async () => {
  await h?.close();
});
const get = async (url: string) => (await h.api('GET', url, undefined, h.tokens.owner)).json;
const post = (url: string, body: unknown, token = h.tokens.owner) => h.api('POST', url, body, token);
const sell = async () => {
  const p = (await get('/api/stock'))[0] as Json;
  expect((await post('/api/counter/sale', { items: [{ productId: p.id, qty: 1 }], payments: [{ method: 'cash', amount: p.price }] })).status).toBe(200);
};
const dayNow = async () => (await get('/api/reports/day')).day;

it('a reset opens the day of the calendar; ending a day opens the following one, whatever the hour', async () => {
  expect(await dayNow()).toBe('2026-12-24');
  h.advance(9 * 60 + 34); // Friday 3:34 am
  expect((await post('/api/ledger/reset', { confirm: true })).json.next).toBe('2026-12-25');
  h.advance(24 * 60); // Saturday 3:34 am
  expect((await post('/api/days/close', {})).json).toMatchObject({ day: '2026-12-25', next: '2026-12-26' });
  h.advance(20 * 60); // Saturday 11:34 pm, before midnight
  expect((await post('/api/days/close', {})).json).toMatchObject({ day: '2026-12-26', next: '2026-12-27' });
  h.advance(3 * 24 * 60); // ended days late: still the following day
  expect((await post('/api/days/close', {})).json).toMatchObject({ day: '2026-12-27', next: '2026-12-28' });
});

it('the owner corrects the date of the open day; nothing but the date changes', async () => {
  // Tuesday 29th by the clock, the open day still says the 28th
  const st = (await h.floor()).stations[0];
  await post(`/api/stations/${st.id}/name`, { name: 'vip 3' });
  const s = (await post('/api/sessions', { stationId: st.id, mode: st.modes[0], kind: 'open' })).json.id;
  await sell();
  h.advance(60);
  await sell();
  const strip = ({ day: _d, generatedAt: _g, ...r }: Json) => r;
  const before = await get('/api/reports/day');
  const log = await get(`/api/reports/sessions?day=${before.day}`);
  expect(log).toHaveLength(2);

  expect((await post('/api/days/redate', { day: '2026-12-29' }, h.tokens.manager)).status).not.toBe(200);
  expect((await post('/api/days/redate', { day: '2026-12-26' })).json.code).toBe('day_taken');
  expect((await post('/api/days/redate', { day: '2027-01-20' })).json.code).toBe('day_in_future');
  expect((await post('/api/days/redate', { day: '2026-12-29' })).json).toEqual({ from: before.day, to: '2026-12-29' });

  const after = await get('/api/reports/day');
  expect(after.day).toBe('2026-12-29');
  expect(strip(after)).toEqual(strip(before));
  expect(await get('/api/reports/sessions?day=2026-12-29')).toEqual(log);
  const floor = await h.floor();
  expect(floor.day).toBe('2026-12-29');
  expect(floor.stations.find((x: Json) => x.id === st.id).typedName).toBe('vip 3');
  expect(floor.sessions.map((x: Json) => x.id)).toEqual([s]);
  // The drawer moved too, and the next sale lands on the corrected day.
  await sell();
  expect((await get('/api/reports/day')).revenue.bills).toBe(3);
  expect((await post('/api/days/close', {})).json).toMatchObject({ day: '2026-12-29', next: '2026-12-30' });
});

it('a day already ended can be moved too, after the open one makes room', async () => {
  await sell();
  const strip = ({ day: _d, generatedAt: _g, ...r }: Json) => r;
  const [ended, open] = [await get('/api/reports/day?day=2026-12-29'), await get('/api/reports/day')];
  const log = await get('/api/reports/sessions?day=2026-12-29');
  expect(ended.revenue.bills).toBe(3);
  expect((await post('/api/days/redate', { from: '2026-12-29', day: '2026-12-30' })).json.code).toBe('day_taken');
  expect((await post('/api/days/redate', { from: '2026-12-30', day: '2027-01-02' })).json.code).toBe('day_in_future');
  expect((await post('/api/days/redate', { from: '2026-12-30', day: '2026-12-31' })).status).toBe(200);
  expect((await post('/api/days/redate', { from: '2026-12-29', day: '2026-12-30' })).status).toBe(200);
  const moved = await get('/api/reports/day?day=2026-12-30');
  expect(moved.day).toBe('2026-12-30');
  expect(strip(moved)).toEqual(strip(ended));
  expect(await get('/api/reports/sessions?day=2026-12-30')).toEqual(log);
  const now = await get('/api/reports/day');
  expect(now.day).toBe('2026-12-31');
  expect(now.revenue).toEqual(open.revenue);
  expect((await h.api('GET', '/api/reports/day?day=2026-12-29', undefined, h.tokens.owner)).status).toBe(404);
  const month = await get('/api/reports/month?month=2026-12');
  expect(month.days.map((d: Json) => d.day)).toEqual(['2026-12-30', '2026-12-31']);
});

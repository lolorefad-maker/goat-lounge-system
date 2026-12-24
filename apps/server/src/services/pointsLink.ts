import { DomainError } from '@lounge/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { mutate, type AppContext } from '../context';
import type { Q } from '../db';
import { branches, sessions, stations } from '../db/schema';
import { getBranch } from './common';
import { customerForPhone } from './rewards';

/**
 * Link with the GOAT points site (goat-points.pages.dev). Nothing here is reachable without the
 * shared key (POINTS_LINK_KEY), which only the points site's server holds.
 *
 * - A customer opens the points page, types their number and picks the device they play on: the
 *   number lands on that device's running session at once (every screen sees it live).
 * - When a session with a number is paid, its played hours go to the points site, which adds the
 *   points by itself (once per session).
 */

/** The shop the link works for: the first branch (an online install has one). */
async function linkBranchId(q: Q): Promise<string> {
  const [b] = await q.select({ id: branches.id }).from(branches).orderBy(asc(branches.createdAt)).limit(1);
  if (!b) throw new DomainError('no_branch', 'No branch');
  return b.id;
}

/** Devices the customer can pick, with whether one is playing now. */
export async function linkStations(q: Q) {
  const branchId = await linkBranchId(q);
  const list = await q
    .select({ id: stations.id, name: stations.name, type: stations.type })
    .from(stations)
    .where(and(eq(stations.branchId, branchId), eq(stations.active, true), isNull(stations.archivedAt)))
    .orderBy(asc(stations.sort), asc(stations.name));
  const running = await q
    .select({ stationId: sessions.stationId, deviceName: sessions.deviceName })
    .from(sessions)
    .where(and(eq(sessions.branchId, branchId), eq(sessions.status, 'running')));
  const busy = new Map(running.map((r) => [r.stationId, r.deviceName]));
  return { stations: list.map((s) => ({ ...s, name: busy.get(s.id) ?? s.name, playing: busy.has(s.id) })) };
}

export const linkCheckinInput = z.object({
  phone: z.string().trim().min(6).max(20),
  name: z.string().trim().max(60).nullish(),
  stationId: z.string().uuid(),
});

/** Puts the customer's number on the session playing on that device. */
export async function linkCheckin(ctx: AppContext, raw: unknown) {
  const input = linkCheckinInput.parse(raw);
  const branchId = await linkBranchId(ctx.db);
  return mutate(ctx, { id: null, branchId }, async (tx, record) => {
    const [st] = await tx
      .select()
      .from(stations)
      .where(and(eq(stations.id, input.stationId), eq(stations.branchId, branchId)));
    if (!st) throw new DomainError('station_unknown', 'Unknown device');
    const [s] = await tx
      .select()
      .from(sessions)
      .where(and(eq(sessions.stationId, st.id), eq(sessions.status, 'running')));
    if (!s) throw new DomainError('station_idle', 'This device is not playing yet');
    const branch = await getBranch(tx, branchId);
    const called = s.deviceName ?? st.name;
    const name = input.name && input.name !== 'لاعب GOAT' ? input.name : null;
    const c = await customerForPhone(tx, branch, { phone: input.phone, name, strict: true });
    if (!c) throw new DomainError('invalid_phone', 'This phone number is not valid');
    await tx
      .update(sessions)
      .set({ customerId: c.id, label: s.label || name || null, updatedAt: new Date(ctx.clock.now()) })
      .where(eq(sessions.id, s.id));
    await record({
      type: 'session.customer_set',
      entity: 'session',
      entityId: s.id,
      payload: { customerId: c.id, via: 'points', phone: c.phone, stationName: called },
    });
    return { station: called, sessionId: s.id };
  });
}

/**
 * Sends a paid session's played time to the points site. Fire and forget: the bill is already
 * paid, so a points site that is down must never fail the checkout (the owner can still add the
 * hours by hand there). The session id makes a repeat harmless.
 */
export function pushPoints(
  ctx: AppContext,
  p: { phone: string; name: string; playedMs: number; sessionId: string; stationName: string | null },
): void {
  const key = ctx.config.pointsLinkKey;
  if (!key || p.playedMs <= 0) return;
  const minutes = Math.floor(p.playedMs / 60_000);
  if (minutes <= 0) return;
  void fetch(`${ctx.config.pointsUrl}/api/link/earn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-link-key': key },
    body: JSON.stringify({ phone: p.phone, name: p.name === p.phone ? '' : p.name, minutes, ref: p.sessionId, station: p.stationName ?? '' }),
    signal: AbortSignal.timeout(15_000),
  })
    .then((r) => {
      if (!r.ok) console.error(`[points] earn failed ${r.status} for session ${p.sessionId}`);
    })
    .catch((err: unknown) => console.error(`[points] earn failed for session ${p.sessionId}`, err));
}

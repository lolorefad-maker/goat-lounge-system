import { DomainError, isHolding, isOwnVip, offersMode, PRICE_AS_REGULAR_TIER, PRICE_AS_VIP_TIER, typedVip } from '@lounge/core';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { mutate, type AppContext } from '../context';
import type { Q } from '../db';
import { pricingRules, reservations, segments, sessions, stations } from '../db/schema';
import type { Actor } from '../lib/auth';
import { notFound } from '../lib/errors';
import { currentDay, getBranch, type Branch } from './common';

export type StationRow = typeof stations.$inferSelect;

export async function getStation(q: Q, branchId: string, id: string): Promise<StationRow> {
  const [s] = await q.select().from(stations).where(and(eq(stations.id, id), eq(stations.branchId, branchId)));
  if (!s) throw notFound('station');
  return s;
}

export function assertUsable(st: StationRow, mode?: string) {
  if (!st.active) throw new DomainError('station_inactive', 'Station is not active');
  if (st.maintenance) throw new DomainError('station_maintenance', 'Station is under maintenance');
  if (mode && !offersMode(st.modes, mode)) throw new DomainError('invalid_mode', `Station does not offer mode "${mode}"`, { mode });
}

export async function assertFree(q: Q, stationId: string) {
  const [busy] = await q
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.stationId, stationId), eq(sessions.status, 'running')));
  if (busy) throw new DomainError('station_busy', 'Station already has a running session', { sessionId: busy.id });
}

/** A confirmed reservation currently holding this station (hold window → start + grace), if any. */
export async function holdingReservation(q: Q, branch: Branch, stationId: string, now: number) {
  const rows = await q
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.branchId, branch.id),
        eq(reservations.stationId, stationId),
        inArray(reservations.status, ['confirmed']),
      ),
    );
  return (
    rows.find((r) =>
      isHolding(
        { startAt: r.startAt.getTime(), minutes: r.minutes, deposit: r.deposit, status: r.status },
        now,
        branch.settings.reservations,
      ),
    ) ?? null
  );
}

const squash = (s: string) => s.toLowerCase().replace(/[\s._-]+/g, '');

/** Whose prices a device named `name` gets: the VIP (or regular) device of that name, else the first one, else that tier's own prices. */
async function pricingLike(q: Q, st: StationRow, vip: boolean, name: string, now: number): Promise<string> {
  const others = (
    await q
      .select()
      .from(stations)
      .where(and(eq(stations.branchId, st.branchId), eq(stations.type, st.type), isNull(stations.archivedAt)))
      .orderBy(asc(stations.sort), asc(stations.name))
  ).filter((s) => s.id !== st.id && (vip ? isOwnVip(s) : s.tier === 'regular' && !isOwnVip(s)));
  const like = others.find((s) => squash(s.name) === squash(name)) ?? others[0];
  if (like) return like.id;
  const tier = vip ? 'vip' : 'regular';
  const rules = await q.select().from(pricingRules).where(and(eq(pricingRules.branchId, st.branchId), eq(pricingRules.active, true)));
  const has = rules.some((r) => {
    const m = r.match as { tiers?: string[] | null; endsAt?: number | null };
    return (r.effect as { kind?: string }).kind === 'rate' && m.tiers?.includes(tier) && (m.endsAt == null || m.endsAt > now);
  });
  if (!has) throw vip ? new DomainError('no_vip_price', 'No VIP price is set') : new DomainError('no_regular_price', 'No regular price is set');
  return vip ? PRICE_AS_VIP_TIER : PRICE_AS_REGULAR_TIER;
}

export const stationNameInput = z.object({ name: z.string().trim().max(80) });

/**
 * The name typed for a device on the floor sheet. The name decides the price — also for the
 * time already played by whoever is on it: "VIP" gives the VIP price, any other name the regular one
 * (even on a device whose class is VIP), and no name the device's own. It lasts until the day ends,
 * like the names themselves.
 */
export async function nameStation(ctx: AppContext, actor: Actor, id: string, raw: unknown) {
  const { name } = stationNameInput.parse(raw);
  return mutate(ctx, actor, async (tx, record) => {
    const now = ctx.clock.now();
    const branch = await getBranch(tx, actor.branchId);
    const st = await getStation(tx, branch.id, id);
    const day = await currentDay(tx, branch, now);
    const before = st.priceAsDay === day ? st.priceAs : null;
    // The device's own prices already fit when the name says what it is anyway.
    const vip = typedVip(st, name);
    const priceAs = vip === isOwnVip(st) ? null : await pricingLike(tx, st, vip, name, now);
    await tx.update(stations).set({ priceAs, priceAsDay: priceAs ? day : null, updatedAt: new Date(now) }).where(eq(stations.id, id));
    const [running] = await tx.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.stationId, id), eq(sessions.status, 'running')));
    if (running) await tx.update(segments).set({ priceAs }).where(and(eq(segments.sessionId, running.id), eq(segments.stationId, id)));
    if (before !== priceAs) await record({ type: 'station.price_as', entity: 'station', entityId: id, payload: { name, priceAs, sessionId: running?.id ?? null } });
    return { id, priceAs };
  });
}

/** The typed pricing a station has right now (typed today), for a session starting on it. */
export const activePriceAs = (st: StationRow, day: string) => (st.priceAsDay === day ? st.priceAs : null);

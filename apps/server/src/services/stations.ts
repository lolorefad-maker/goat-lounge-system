import { DomainError, isHolding, isVipName, offersMode, PRICE_AS_VIP_TIER } from '@lounge/core';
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

/** Whose prices a device named `name` gets: the VIP device of that name, else the first VIP one, else the VIP tier's own prices. */
async function vipPricing(q: Q, st: StationRow, name: string, now: number): Promise<string> {
  const others = (
    await q
      .select()
      .from(stations)
      .where(and(eq(stations.branchId, st.branchId), eq(stations.type, st.type), isNull(stations.archivedAt)))
      .orderBy(asc(stations.sort), asc(stations.name))
  ).filter((s) => s.id !== st.id && (s.tier === 'vip' || isVipName(s.name)));
  const vip = others.find((s) => squash(s.name) === squash(name)) ?? others[0];
  if (vip) return vip.id;
  const rules = await q.select().from(pricingRules).where(and(eq(pricingRules.branchId, st.branchId), eq(pricingRules.active, true)));
  const has = rules.some((r) => {
    const m = r.match as { tiers?: string[] | null; endsAt?: number | null };
    return (r.effect as { kind?: string }).kind === 'rate' && m.tiers?.includes('vip') && (m.endsAt == null || m.endsAt > now);
  });
  if (!has) throw new DomainError('no_vip_price', 'No VIP price is set');
  return PRICE_AS_VIP_TIER;
}

export const stationNameInput = z.object({ name: z.string().trim().max(80) });

/**
 * The name typed for a device on the floor sheet. "VIP" gives it the VIP price — also for the time
 * already played by whoever is on it — and taking the word off gives its own price back. It lasts
 * until the day ends, like the names themselves.
 */
export async function nameStation(ctx: AppContext, actor: Actor, id: string, raw: unknown) {
  const { name } = stationNameInput.parse(raw);
  return mutate(ctx, actor, async (tx, record) => {
    const now = ctx.clock.now();
    const branch = await getBranch(tx, actor.branchId);
    const st = await getStation(tx, branch.id, id);
    const day = await currentDay(tx, branch, now);
    const before = st.priceAsDay === day ? st.priceAs : null;
    // A VIP device already has its own VIP prices.
    const priceAs = isVipName(name) && st.tier !== 'vip' && !isVipName(st.name) ? await vipPricing(tx, st, name, now) : null;
    await tx.update(stations).set({ priceAs, priceAsDay: priceAs ? day : null, updatedAt: new Date(now) }).where(eq(stations.id, id));
    const [running] = await tx.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.stationId, id), eq(sessions.status, 'running')));
    if (running) await tx.update(segments).set({ priceAs }).where(and(eq(segments.sessionId, running.id), eq(segments.stationId, id)));
    if (before !== priceAs) await record({ type: 'station.price_as', entity: 'station', entityId: id, payload: { name, priceAs, sessionId: running?.id ?? null } });
    return { id, priceAs };
  });
}

/** The VIP pricing a station has right now (typed today), for a session starting on it. */
export const activePriceAs = (st: StationRow, day: string) => (st.priceAsDay === day ? st.priceAs : null);

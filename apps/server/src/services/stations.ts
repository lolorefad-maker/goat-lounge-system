import { DomainError, isHolding, offersMode, ownKind, playsAs, PRICE_AS_REGULAR_TIER, PRICE_AS_VIP_TIER, typedKind, type DeviceKind } from '@lounge/core';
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

/**
 * Whose prices a device named `name` gets when it is to play as `kind`: the device of that kind and
 * name, else the first of that kind, else the class's own prices. Null = the shop has no such price.
 */
async function pricingLike(q: Q, st: StationRow, kind: DeviceKind, name: string, now: number): Promise<string | null> {
  const type = kind === 'vr' ? 'vr' : st.type === 'vr' ? 'ps5' : st.type;
  const others = (await branchStations(q, st.branchId)).filter(
    (s) => s.id !== st.id && s.active && s.type === type && ownKind(s) === kind && (kind !== 'regular' || s.tier === 'regular'),
  );
  const like = others.find((s) => squash(s.name) === squash(name)) ?? others[0];
  if (like) return like.id;
  if (kind === 'vr') return null;
  const rules = await q.select().from(pricingRules).where(and(eq(pricingRules.branchId, st.branchId), eq(pricingRules.active, true)));
  const has = rules.some((r) => {
    const m = r.match as { tiers?: string[] | null; endsAt?: number | null };
    return (r.effect as { kind?: string }).kind === 'rate' && m.tiers?.includes(kind) && (m.endsAt == null || m.endsAt > now);
  });
  return has ? (kind === 'vip' ? PRICE_AS_VIP_TIER : PRICE_AS_REGULAR_TIER) : null;
}

const branchStations = (q: Q, branchId: string) =>
  q
    .select()
    .from(stations)
    .where(and(eq(stations.branchId, branchId), isNull(stations.archivedAt)))
    .orderBy(asc(stations.sort), asc(stations.name));

/** Whose prices a device has now: by the name typed today, else as a regular device (no row is reserved for VIP or VR). */
export async function currentPriceAs(q: Q, st: StationRow, day: string, now: number): Promise<string | null> {
  if (st.priceAsDay === day) return st.priceAs;
  return ownKind(st) === 'regular' ? null : pricingLike(q, st, 'regular', '', now);
}

/** The modes a device offers while it is priced as `priceAs`. */
export async function modesAs(q: Q, st: StationRow, priceAs: string | null): Promise<StationRow> {
  return priceAs ? { ...st, modes: playsAs(st, priceAs, await branchStations(q, st.branchId)).modes } : st;
}

/** Checks that `mode` can start on the device now; returns whose prices it gets. With nothing typed, a mode only the device itself has (VR) brings its own prices. */
export async function usableAs(q: Q, st: StationRow, mode: string, day: string, now: number): Promise<string | null> {
  const priceAs = await currentPriceAs(q, st, day, now);
  const as = await modesAs(q, st, priceAs);
  const own = st.priceAsDay !== day && !offersMode(as.modes, mode) && offersMode(st.modes, mode);
  assertUsable(own ? st : as, mode);
  return own ? null : priceAs;
}

/**
 * What a device is called: the name typed on the floor today; without one its own name — or, where
 * the settings call it a VIP or VR device, just its row number, as no row is reserved for those.
 */
export function calledName(st: StationRow, day: string, all: StationRow[]): string {
  const typed = st.priceAsDay === day ? st.typedName?.trim() : '';
  if (typed) return typed;
  const row = all.filter((s) => s.active).findIndex((s) => s.id === st.id);
  return ownKind(st) === 'regular' || row < 0 ? st.name : `جهاز ${row + 1}`;
}
export const deviceName = async (q: Q, st: StationRow, day: string) => calledName(st, day, await branchStations(q, st.branchId));

export const stationNameInput = z.object({ name: z.string().trim().max(80) });

/**
 * The name typed for a device on the floor sheet. The name decides what the device is and what it
 * costs — also for the time already played by whoever is on it: "VIP" a VIP one, "VR" a VR one, any
 * other name (or none) a regular one, whatever the settings say. It lasts until the day ends, like
 * the names themselves.
 */
export async function nameStation(ctx: AppContext, actor: Actor, id: string, raw: unknown) {
  const { name } = stationNameInput.parse(raw);
  return mutate(ctx, actor, async (tx, record) => {
    const now = ctx.clock.now();
    const branch = await getBranch(tx, actor.branchId);
    const st = await getStation(tx, branch.id, id);
    const day = await currentDay(tx, branch, now);
    const before = await currentPriceAs(tx, st, day, now);
    const kind = typedKind(name);
    const priceAs = kind === ownKind(st) ? null : await pricingLike(tx, st, kind, name, now);
    if (!priceAs && kind !== ownKind(st) && kind !== 'regular') throw new DomainError(kind === 'vr' ? 'no_vr_price' : 'no_vip_price', `No ${kind} price is set`);
    await tx.update(stations).set({ typedName: name || null, priceAs, priceAsDay: day, updatedAt: new Date(now) }).where(eq(stations.id, id));

    const [running] = await tx.select({ id: sessions.id, deviceName: sessions.deviceName }).from(sessions).where(and(eq(sessions.stationId, id), eq(sessions.status, 'running')));
    const called = await deviceName(tx, { ...st, typedName: name, priceAsDay: day }, day);
    const renamed = called !== (await deviceName(tx, st, day)) || (!!running && running.deviceName !== called);
    let repriced = false;
    if (running) {
      await tx.update(sessions).set({ deviceName: called }).where(eq(sessions.id, running.id));
      const { modes } = await modesAs(tx, st, priceAs);
      const segs = await tx.select().from(segments).where(and(eq(segments.sessionId, running.id), eq(segments.stationId, id)));
      for (const g of segs) {
        // 2 Hands does not exist on a VR device, nor the other way round.
        const mode = offersMode(modes, g.mode) ? g.mode : modes[0]!;
        if (g.priceAs === priceAs && g.mode === mode) continue;
        repriced = true;
        await tx.update(segments).set({ priceAs, mode }).where(eq(segments.id, g.id));
      }
    }
    if (renamed || repriced || before !== priceAs) await record({ type: 'station.price_as', entity: 'station', entityId: id, payload: { name: called, kind, priceAs, sessionId: running?.id ?? null } });
    return { id, priceAs, kind: priceAs || kind === ownKind(st) ? kind : ownKind(st) };
  });
}

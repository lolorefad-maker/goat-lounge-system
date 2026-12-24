import {
  computeTimeBill,
  isHolding,
  liveState,
  pricedAs,
  pricePackageSchema,
  pricingRuleSchema,
  quoteRate,
  type BillingContext,
  type LiveStatus,
  type TimeBill,
  isOwnVip,
} from '@lounge/core';
import { useMemo, useRef } from 'react';
import type { Floor, FloorSession, Reservation, Station } from './types';

export type UiStatus = 'free' | 'active' | 'ending' | 'overtime' | 'paused' | 'reserved' | 'off';

export interface StationView {
  station: Station;
  status: UiStatus;
  session: FloorSession | null;
  bill: TimeBill | null;
  live: ReturnType<typeof liveState> | null;
  /** Reservation holding the station now, or the next one today. */
  reservation: Reservation | null;
  holding: boolean;
}

/** Billing context built once per floor snapshot (rules & packages validated by the same schemas as the server). */
export function useBillingContext(floor: Floor | undefined): BillingContext | null {
  const rawRules = floor?.rules;
  const rawPackages = floor?.packages;
  const stations = floor?.stations;
  const tz = floor?.branch.timezone;
  const policy = floor?.branch.settings.billing;
  // Unchanged parts keep their identity between refetches, so this is rebuilt only when a price or a station changes.
  return useMemo(() => {
    if (!rawRules || !rawPackages || !stations || !tz || !policy) return null;
    const rules = rawRules.flatMap((r) => {
      const p = pricingRuleSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
    const packages = rawPackages.flatMap((r) => {
      const p = pricePackageSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
    return { tz, stations: Object.fromEntries(stations.map((s) => [s.id, { id: s.id, type: s.type, tier: s.tier }])), rules, packages, policy };
  }, [rawRules, rawPackages, stations, tz, policy]);
}

export function sessionBill(s: FloorSession, ctx: BillingContext, now: number): TimeBill | null {
  try {
    return computeTimeBill(
      { kind: s.kind, plannedMinutes: s.plannedMinutes, packageId: s.packageId, segments: s.segments },
      ctx,
      s.status === 'running' ? now : (s.endedAt ?? now),
    );
  } catch {
    return null;
  }
}

export function stationViews(floor: Floor, ctx: BillingContext, now: number): StationView[] {
  const policy = floor.branch.settings;
  return floor.stations
    .filter((s) => s.active)
    .map((station) => {
      const session = floor.sessions.find((x) => x.status === 'running' && x.stationId === station.id) ?? null;
      const upcoming = floor.reservations
        .filter((r) => r.stationId === station.id && r.status === 'confirmed')
        .sort((a, b) => a.startAt - b.startAt);
      const holdingRes = upcoming.find((r) => isHolding(r, now, policy.reservations)) ?? null;
      const nextRes = holdingRes ?? upcoming.find((r) => r.startAt > now) ?? null;

      let status: UiStatus = 'free';
      let bill: TimeBill | null = null;
      let live: StationView['live'] = null;
      if (station.maintenance) status = 'off';
      else if (session) {
        const tl = { kind: session.kind, plannedMinutes: session.plannedMinutes, packageId: session.packageId, segments: session.segments };
        live = liveState(tl, now, policy.billing.endingSoonMinutes);
        bill = sessionBill(session, ctx, now);
        status = mapLive(live.status);
      } else if (holdingRes) status = 'reserved';

      return { station, status, session, bill, live, reservation: nextRes, holding: !!holdingRes };
    });
}

function mapLive(s: LiveStatus): UiStatus {
  return s === 'ended' ? 'free' : s;
}

export function rateNow(ctx: BillingContext, station: Station, mode: string, now: number) {
  return quoteRate(ctx.rules, pricingStation(ctx, station), mode, now, ctx.tz);
}

/** VIP today: by its own class or name, unless the name typed on the floor says otherwise (`priceAs`). */
export const isVip = (s: Station) => isOwnVip(s) !== !!s.priceAs;

/** The station whose prices apply (see `priceAs`). */
export const pricingStation = (ctx: BillingContext, s: Station) => pricedAs(ctx.stations, { id: s.id, type: s.type, tier: s.tier }, s.priceAs);

/** Played / remaining time of a session at `now`: cheap enough for a clock that ticks every second. */
export function sessionClock(s: FloorSession, now: number) {
  return liveState({ kind: s.kind, plannedMinutes: s.plannedMinutes, packageId: s.packageId, segments: s.segments }, s.endedAt ?? now, 0);
}

/**
 * Keeps yesterday's object for every station whose picture did not change, so memoized cards and
 * rows skip their work. Seconds are not part of the picture (`<LiveTime>` shows them); captions that
 * depend on the time of day get a new object once a minute.
 */
export function useStableViews(views: StationView[], now: number): StationView[] {
  const prev = useRef(new Map<string, { key: unknown[]; view: StationView }>());
  return useMemo(() => {
    const next = new Map<string, { key: unknown[]; view: StationView }>();
    const out = views.map((view) => {
      const minute = view.session || view.reservation ? Math.floor(now / 60_000) : 0;
      const key = [view.station, view.session, view.reservation, view.holding, view.status, view.bill?.total, view.bill && Math.round(view.bill.billableMs / 60_000), minute];
      const old = prev.current.get(view.station.id);
      const entry = old && old.key.every((k, i) => k === key[i]) ? old : { key, view };
      next.set(view.station.id, entry);
      return entry.view;
    });
    prev.current = next;
    return out;
  }, [views, now]);
}

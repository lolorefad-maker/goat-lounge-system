import { MINUTE, ownKind, playsAs } from '@lounge/core';
import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import type { Q } from '../db';
import { customers, orderItems, orders, payments, reservations, sessions, users } from '../db/schema';
import { carriedSoFar } from './carries';
import { currentDay, getBranch, loadSegments } from './common';
import { listControllers } from './controllers';
import { calledName, currentPriceAs } from './stations';
import { currentShift, uncountedShifts } from './shifts';
import { listArchivedStations, listPackages, listRules, listStations } from './settings';

/**
 * Everything a floor screen needs in one round trip. Clients compute live timers and
 * running costs locally with @lounge/core from these timestamps, so a tablet can refresh
 * or reconnect without losing a second — the server's data is the truth.
 */
export async function floorSnapshot(q: Q, branchId: string, now: number) {
  const branch = await getBranch(q, branchId);
  const [day, stationRows, archivedStations, rules, pkgs, shift, uncounted, controllerRows] = await Promise.all([
    currentDay(q, branch, now),
    listStations(q, branchId),
    listArchivedStations(q, branchId),
    listRules(q, branchId),
    listPackages(q, branchId),
    currentShift(q, branchId),
    uncountedShifts(q, branchId),
    listControllers(q, branchId),
  ]);

  const live = await q
    .select()
    .from(sessions)
    .where(and(eq(sessions.branchId, branchId), inArray(sessions.status, ['running', 'ended'])));
  const ids = live.map((s) => s.id);
  const segs = await loadSegments(q, ids);
  const carried = await carriedSoFar(q, ids);

  const items = ids.length
    ? await q
        .select({ sessionId: orders.sessionId, name: orderItems.name, qty: orderItems.qty, unitPrice: orderItems.unitPrice, voided: orderItems.voided })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .where(and(inArray(orders.sessionId, ids), eq(orders.status, 'open')))
    : [];

  const custIds = [...new Set(live.map((s) => s.customerId).filter((x): x is string => !!x))];
  const custRows = custIds.length ? await q.select({ id: customers.id, name: customers.name, phone: customers.phone }).from(customers).where(inArray(customers.id, custIds)) : [];
  const custOf = new Map(custRows.map((c) => [c.id, c]));

  // Who opened each device (staff name), so the floor can show how many each user has open.
  const openerIds = [...new Set(live.map((s) => s.createdBy).filter((x): x is string => !!x))];
  const openerRows = openerIds.length ? await q.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, openerIds)) : [];
  const openerOf = new Map(openerRows.map((u) => [u.id, u.name]));

  const resIds = live.map((s) => s.reservationId).filter((x): x is string => !!x);
  const paidRows = ids.length
    ? await q
        .select({ sessionId: payments.sessionId, method: payments.method, amount: payments.amount, billId: payments.billId })
        .from(payments)
        .where(and(eq(payments.branchId, branchId), inArray(payments.sessionId, ids)))
    : [];
  const depositRows = resIds.length
    ? await q
        .select({ reservationId: payments.reservationId, method: payments.method, amount: payments.amount, billId: payments.billId })
        .from(payments)
        .where(and(inArray(payments.reservationId, resIds), eq(payments.kind, 'deposit')))
    : [];

  const upcoming = await q
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.branchId, branchId),
        inArray(reservations.status, ['confirmed']),
        gte(reservations.startAt, new Date(now - 6 * 60 * MINUTE)),
        lt(reservations.startAt, new Date(now + 24 * 60 * MINUTE)),
      ),
    );

  // What each device is right now: what whoever is on it pays, else the name typed today (none = regular).
  const stationsNow = [];
  for (const st of stationRows) {
    const { priceAsDay, typedName, ...s } = st;
    const on = live.find((x) => x.stationId === s.id && x.status === 'running');
    const seg = on && (segs.get(on.id) ?? []).filter((g) => g.stationId === s.id).at(-1);
    const priceAs = seg ? seg.priceAs : await currentPriceAs(q, st, day, now);
    const as = playsAs(st, priceAs, stationRows);
    const tier = as.kind === 'vip' ? 'vip' : s.tier === 'vip' ? 'regular' : s.tier;
    stationsNow.push({ ...s, typedName: priceAsDay === day ? typedName : null, called: calledName(st, day, stationRows), priceAs, kind: as.kind, type: as.type, modes: as.modes, tier, own: { type: s.type, tier: s.tier, kind: ownKind(s) } });
  }

  return {
    now,
    day,
    branch: {
      id: branch.id,
      name: branch.name,
      timezone: branch.timezone,
      currency: branch.currency,
      currencyDecimals: branch.currencyDecimals,
      locale: branch.locale,
      settings: branch.settings,
    },
    shift,
    /** Drawers the day's end closed by itself and nobody counted yet. */
    uncountedShifts: uncounted,
    /** `kind`, `type`, `modes`, `tier`: as played now; `own`: as set in the settings. */
    stations: stationsNow,
    /** Deleted stations (id + name), so past sessions in the ledger still name their station. */
    archivedStations,
    rules,
    packages: pkgs,
    reservations: upcoming.map((r) => ({ ...r, startAt: r.startAt.getTime() })),
    controllers: controllerRows.map((c) => ({
      id: c.id,
      number: c.number,
      stationId: c.stationId,
      status: c.status,
      chargingSince: c.chargingSince?.getTime() ?? null,
      readyAt: c.readyAt?.getTime() ?? null,
      note: c.note,
    })),
    sessions: live.map((s) => {
      const its = items.filter((i) => i.sessionId === s.id && !i.voided);
      const paidByMethod: Record<string, number> = {};
      for (const p of [
        ...paidRows.filter((p) => p.sessionId === s.id && !p.billId),
        ...depositRows.filter((p) => p.reservationId === s.reservationId && !p.billId),
      ]) {
        paidByMethod[p.method] = (paidByMethod[p.method] ?? 0) + p.amount;
      }
      const paid = Object.values(paidByMethod).reduce((a, b) => a + b, 0);
      return {
        id: s.id,
        kind: s.kind,
        status: s.status,
        stationId: s.stationId,
        /** What the device is called in the ledger and on the bill. */
        deviceName: s.deviceName ?? null,
        plannedMinutes: s.plannedMinutes,
        packageId: s.packageId,
        label: s.label,
        /** The number registered for this session (it earns a free hour after a long session). */
        customer: s.customerId && custOf.get(s.customerId)?.phone ? { id: s.customerId, name: custOf.get(s.customerId)!.name, phone: custOf.get(s.customerId)!.phone } : null,
        /** The staff member who opened it (null for one opened by the system). */
        openedBy: s.createdBy && openerOf.has(s.createdBy) ? { id: s.createdBy, name: openerOf.get(s.createdBy)! } : null,
        reservationId: s.reservationId,
        startedAt: s.startedAt.getTime(),
        endedAt: s.endedAt?.getTime() ?? null,
        itemsCount: its.reduce((a, i) => a + i.qty, 0),
        itemsTotal: its.reduce((a, i) => a + i.qty * i.unitPrice, 0),
        /** What was taken so far, by name (the ledger lists it for a device still open). */
        items: [...its.reduce((m, i) => {
          const cur = m.get(i.name) ?? { name: i.name, qty: 0, amount: 0 };
          return m.set(i.name, { name: i.name, qty: cur.qty + i.qty, amount: cur.amount + i.qty * i.unitPrice });
        }, new Map<string, { name: string; qty: number; amount: number }>()).values()],
        paid,
        paidByMethod,
        /** Already counted in an earlier day's income (it ran past that day's end) — for the ledger only. */
        carried: { time: carried.get(s.id)?.time ?? 0, items: carried.get(s.id)?.items ?? 0 },
        segments: (segs.get(s.id) ?? []).map((g) => ({
          stationId: g.stationId,
          mode: g.mode,
          paused: g.paused,
          startedAt: g.startedAt.getTime(),
          endedAt: g.endedAt?.getTime() ?? null,
          priceAs: g.priceAs,
        })),
      };
    }),
  };
}

export type FloorSnapshot = Awaited<ReturnType<typeof floorSnapshot>>;

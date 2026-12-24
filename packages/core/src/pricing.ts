import { z } from 'zod';
import { atLocalMinutes, minutesOfDay, parseHHmm, toLocal } from './time';

/**
 * Pricing is a list of rules the owner edits in the UI.
 *
 * At any instant, for a given station + play mode:
 *   1. the highest-priority matching `rate` rule sets the hourly price;
 *   2. the highest-priority matching `percent` rule (if any) adjusts it (e.g. happy hour −20%).
 * Ties break on specificity (more conditions wins), then id, so results are deterministic.
 */

const hhmm = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'HH:mm');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

export const ruleMatchSchema = z.object({
  stationIds: z.array(z.string()).nullish(),
  stationTypes: z.array(z.string()).nullish(),
  tiers: z.array(z.string()).nullish(),
  modes: z.array(z.string()).nullish(),
  /** ISO weekdays: 1 = Monday … 7 = Sunday. For windows crossing midnight, the day the window started. */
  daysOfWeek: z.array(z.number().int().min(1).max(7)).nullish(),
  /** Local time window [from, to). If to ≤ from the window crosses midnight. */
  timeFrom: hhmm.nullish(),
  timeTo: hhmm.nullish(),
  dateFrom: isoDate.nullish(),
  dateTo: isoDate.nullish(),
  /**
   * Validity in absolute time [startsAt, endsAt) (epoch ms). Set by the server: an edited price
   * ends the old version *now* and starts the new one *now*, so time already played keeps the
   * price it was played at. Also used by the owner's one-tap "discount now".
   */
  startsAt: z.number().int().nullish(),
  endsAt: z.number().int().nullish(),
});

export const ruleEffectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rate'), perHour: z.number().int().min(0) }),
  z.object({ kind: z.literal('percent'), percent: z.number().min(-100).max(500) }),
]);

export const pricingRuleSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  priority: z.number().int().default(0),
  active: z.boolean().default(true),
  match: ruleMatchSchema.prefault({}),
  effect: ruleEffectSchema,
});

export const packageMatchSchema = z.object({
  stationTypes: z.array(z.string()).nullish(),
  tiers: z.array(z.string()).nullish(),
  modes: z.array(z.string()).nullish(),
});

export const pricePackageSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  minutes: z.number().int().min(1),
  price: z.number().int().min(0),
  active: z.boolean().default(true),
  match: packageMatchSchema.prefault({}),
});

export type RuleMatch = z.output<typeof ruleMatchSchema>;
export type RuleEffect = z.output<typeof ruleEffectSchema>;
export type PricingRule = z.output<typeof pricingRuleSchema>;
export type PricePackage = z.output<typeof pricePackageSchema>;

export interface StationInfo {
  id: string;
  type: string;
  tier: string;
}

export interface RateQuote {
  /** Minor units per hour (may be fractional after a percent adjustment). */
  perHour: number;
  baseRuleId: string;
  percentRuleId: string | null;
}

/** Play mode of three controllers. */
export const THREE_HANDS = 'triple';

/** `priceAs` value: no VIP device exists, so the prices of the VIP tier itself apply. */
export const PRICE_AS_VIP_TIER = 'tier:vip';
/** `priceAs` value: no regular device exists, so the prices of the regular tier itself apply. */
export const PRICE_AS_REGULAR_TIER = 'tier:regular';

/** "VIP", "vip 2", "في اي بي", "ڤي آي بي"… */
export const isVipName = (name: string) => /v[\s._-]*i[\s._-]*p/i.test(name) || /[فڤ][يىی][\s._-]*[اآأإ][يىی][\s._-]*[بپ][يىی]/.test(name);

/** VIP by its own class or its own name. */
export const isOwnVip = (s: { tier: string; name: string }) => s.tier === 'vip' || isVipName(s.name);

/** What a device is played (and priced) as. */
export type DeviceKind = 'regular' | 'vip' | 'vr';

/** "VR", "vr 2", "في ار"… as a word of its own. */
export const isVrName = (name: string) => /(^|[^a-z])v[\s._-]*r([^a-z]|$)/i.test(name) || /(^|\s)[فڤ][يىی][\s._-]*[اآأ]ر(\s|\d|$)/.test(name);

/** What a device is in the settings. */
export const ownKind = (s: { type: string; tier: string; name: string }): DeviceKind => (s.type === 'vr' ? 'vr' : isOwnVip(s) ? 'vip' : 'regular');

/** What the name typed on the floor makes of a device today. No row is reserved: without a name it is a regular one. */
export const typedKind = (typed: string): DeviceKind => (isVrName(typed) ? 'vr' : isVipName(typed) ? 'vip' : 'regular');

/** What a device priced as `priceAs` plays like: its kind, type and modes. */
export function playsAs<S extends { id: string; type: string; tier: string; name: string; modes: string[] }>(s: S, priceAs: string | null | undefined, all: readonly S[]): { kind: DeviceKind; type: string; modes: string[] } {
  const own = { kind: ownKind(s), type: s.type, modes: s.modes };
  if (!priceAs) return own;
  if (priceAs === PRICE_AS_VIP_TIER || priceAs === PRICE_AS_REGULAR_TIER) {
    const kind = priceAs === PRICE_AS_VIP_TIER ? 'vip' : 'regular';
    return s.type === 'vr' ? { kind, type: 'ps5', modes: ['single', 'multi'] } : { ...own, kind };
  }
  const like = all.find((x) => x.id === priceAs);
  return like ? { kind: ownKind(like), type: like.type, modes: like.type === s.type ? s.modes : like.modes } : own;
}

/** The station a price is looked up for: itself, or the one it is priced as. */
export function pricedAs(stations: Record<string, StationInfo>, s: StationInfo, priceAs: string | null | undefined): StationInfo {
  if (!priceAs) return s;
  // No id: the station's own price must not win over the VIP tier's.
  if (priceAs === PRICE_AS_VIP_TIER) return { id: '', type: s.type === 'vr' ? 'ps5' : s.type, tier: 'vip' };
  if (priceAs === PRICE_AS_REGULAR_TIER) return { id: '', type: s.type === 'vr' ? 'ps5' : s.type, tier: 'regular' };
  return stations[priceAs] ?? s;
}

/** Every mode a station plays: one with 2 and 4 Hands also plays 3 Hands. */
export function playModes(modes: readonly string[]): string[] {
  if (!modes.includes('single') || !modes.includes('multi') || modes.includes(THREE_HANDS)) return [...modes];
  return modes.flatMap((m) => (m === 'multi' ? [THREE_HANDS, m] : [m]));
}

/** Can this mode be played on a station offering `modes`? GTA 6 runs on anything with 2 or 4 Hands. */
export const offersMode = (modes: readonly string[], mode: string) =>
  playModes(modes).includes(mode) || (mode === 'gta6' && (modes.includes('single') || modes.includes('multi')));

const inList = <T>(list: readonly T[] | null | undefined, v: T) => !list || list.length === 0 || list.includes(v);

function specificity(m: RuleMatch): number {
  let n = 0;
  if (m.stationIds?.length) n += 4;
  if (m.stationTypes?.length) n++;
  if (m.tiers?.length) n++;
  if (m.modes?.length) n++;
  if (m.daysOfWeek?.length) n++;
  if (m.timeFrom || m.timeTo) n++;
  if (m.dateFrom || m.dateTo) n++;
  return n;
}

export function ruleAppliesAt(rule: PricingRule, station: StationInfo, mode: string, t: number, tz: string): boolean {
  const m = rule.match;
  if (!inList(m.stationIds, station.id)) return false;
  if (!inList(m.stationTypes, station.type)) return false;
  if (!inList(m.tiers, station.tier)) return false;
  if (!inList(m.modes, mode)) return false;
  if (m.startsAt != null && t < m.startsAt) return false;
  if (m.endsAt != null && t >= m.endsAt) return false;

  // Most rules have no hours or days: skip the calendar work (this runs for every device, all the time).
  if (!m.timeFrom && !m.timeTo && !m.daysOfWeek?.length && !m.dateFrom && !m.dateTo) return true;

  const dt = toLocal(t, tz);
  let anchor = dt;
  if (m.timeFrom || m.timeTo) {
    const from = parseHHmm(m.timeFrom ?? '00:00');
    const to = parseHHmm(m.timeTo ?? '24:00');
    const now = minutesOfDay(dt);
    if (from < to) {
      if (now < from || now >= to) return false;
    } else if (from > to) {
      if (now >= from) anchor = dt;
      else if (now < to) anchor = dt.minus({ days: 1 });
      else return false;
    }
    // from === to → whole day
  }

  if (m.daysOfWeek?.length && !m.daysOfWeek.includes(anchor.weekday)) return false;
  const date = anchor.toISODate()!;
  if (m.dateFrom && date < m.dateFrom) return false;
  if (m.dateTo && date > m.dateTo) return false;
  return true;
}

function pickTop(rules: PricingRule[]): PricingRule | undefined {
  return [...rules].sort(
    (a, b) => b.priority - a.priority || specificity(b.match) - specificity(a.match) || a.id.localeCompare(b.id),
  )[0];
}

export function quoteRate(
  rules: PricingRule[],
  station: StationInfo,
  mode: string,
  t: number,
  tz: string,
): RateQuote | null {
  const applicable = rules.filter((r) => r.active && ruleAppliesAt(r, station, mode, t, tz));
  let rates = applicable.filter((r) => r.effect.kind === 'rate');
  // A price for "any mode" does not name 3 Hands: 2 and 4 Hands may have their own, so go between them.
  if (mode === THREE_HANDS) rates = rates.filter((r) => r.match.modes?.includes(THREE_HANDS));
  const base = pickTop(rates);
  if (base && base.effect.kind === 'rate') {
    const pct = pickTop(applicable.filter((r) => r.effect.kind === 'percent'));
    let perHour: number = base.effect.perHour;
    if (pct && pct.effect.kind === 'percent') perHour = perHour * (1 + pct.effect.percent / 100);
    return { perHour: Math.max(0, perHour), baseRuleId: base.id, percentRuleId: pct?.id ?? null };
  }
  return builtInRate(rules, station, mode, t, tz);
}

/** Prices of the modes that need no rule of their own: 3 Hands and GTA 6. */
function builtInRate(rules: PricingRule[], station: StationInfo, mode: string, t: number, tz: string): RateQuote | null {
  // 3 Hands sits halfway between 2 and 4 Hands until the owner gives it a price.
  if (mode === THREE_HANDS) {
    const two = quoteRate(rules, station, 'single', t, tz);
    const four = quoteRate(rules, station, 'multi', t, tz);
    if (two && four) return { ...two, perHour: (two.perHour + four.perHour) / 2 };
    return two ?? four;
  }
  // Built-in fixed rate for GTA 6 (2.500 JOD / hour = 2500 fils) on all stations
  if (mode === 'gta6') {
    return { perHour: 2500, baseRuleId: 'gta6_fixed', percentRuleId: null };
  }
  return null;
}

/**
 * Instants inside (a, b) where a rule could start or stop applying: every rule's
 * time-window edge and every local midnight (weekday/date changes).
 */
export function rateBoundaries(rules: PricingRule[], a: number, b: number, tz: string): number[] {
  if (b <= a) return [];
  const edges = new Set<number>([0]);
  // Midnights and hours only matter when some price depends on the calendar.
  let calendar = false;
  for (const r of rules) {
    if (!r.active) continue;
    const m = r.match;
    if (m.timeFrom || m.timeTo || m.daysOfWeek?.length || m.dateFrom || m.dateTo) calendar = true;
    if (r.match.timeFrom) edges.add(parseHHmm(r.match.timeFrom) % 1440);
    if (r.match.timeTo) edges.add(parseHHmm(r.match.timeTo) % 1440);
  }
  const out = new Set<number>();
  for (const r of rules) {
    if (!r.active) continue;
    for (const edge of [r.match.startsAt, r.match.endsAt]) if (edge != null && edge > a && edge < b) out.add(edge);
  }
  if (!calendar) return [...out].sort((x, y) => x - y);
  let day = toLocal(a, tz).startOf('day');
  while (day.toMillis() < b) {
    for (const minutes of edges) {
      const inst = atLocalMinutes(day, minutes).toMillis();
      if (inst > a && inst < b) out.add(inst);
    }
    day = day.plus({ days: 1 }).startOf('day');
  }
  return [...out].sort((x, y) => x - y);
}

export function packageMatches(pkg: PricePackage, station: StationInfo, mode: string): boolean {
  return (
    inList(pkg.match.stationTypes, station.type) && inList(pkg.match.tiers, station.tier) && inList(pkg.match.modes, mode)
  );
}

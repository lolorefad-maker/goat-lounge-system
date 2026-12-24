import { isOwnVip, parseMoney, quoteRate, type PricingRule } from '@lounge/core';
import { Field, Input } from '../../components/ui/primitives';
import { useT } from '../../i18n';
import { api } from '../../lib/api';
import { useFmt, type Fmt } from '../../lib/format';
import type { SettingsBundle } from '../../lib/queries';
import type { Station } from '../../lib/types';

/** The modes a device has its own hourly price for. */
export const PRICED_MODES = ['single', 'triple', 'multi'] as const;
export type PricedMode = (typeof PRICED_MODES)[number];

export interface StationRate {
  perHour: number | null;
  /** The device's own price rule, when it has one. */
  ruleId: string | null;
}
export type StationRates = Record<PricedMode, StationRate>;
type Who = Pick<Station, 'id' | 'type' | 'tier'>;

/** What each mode costs on a device: its own price, else what its type and class pay. */
export function stationRates(rules: SettingsBundle['rules'], station: Who, tz: string): StationRates {
  const active = rules.filter((r) => r.active) as unknown as PricingRule[];
  const one = (mode: PricedMode): StationRate => {
    const own = active.filter((r) => r.effect.kind === 'rate' && r.match.stationIds?.includes(station.id) && r.match.modes?.includes(mode)).at(-1);
    if (own?.effect.kind === 'rate') return { perHour: own.effect.perHour, ruleId: own.id };
    // The usual price, without discounts and happy hours.
    const usual = active.filter((r) => r.effect.kind === 'rate' && !r.match.timeFrom && !r.match.timeTo && !r.match.daysOfWeek?.length);
    return { perHour: quoteRate(usual, station, mode, Date.now(), tz)?.perHour ?? null, ruleId: null };
  };
  return { single: one('single'), triple: one('triple'), multi: one('multi') };
}

export interface PriceForm {
  prices: Record<PricedMode, string>;
  ruleIds: Record<PricedMode, string | null>;
}

/** 3 Hands stays empty until the owner prices it: it then follows the 2 and 4 Hands prices by itself. */
export function priceForm(rates: StationRates, f: Fmt): PriceForm {
  const text = (m: PricedMode) => (rates[m].perHour == null || (m === 'triple' && !rates[m].ruleId) ? '' : String(f.toMajor(Math.round(rates[m].perHour!))));
  return {
    prices: { single: text('single'), triple: text('triple'), multi: text('multi') },
    ruleIds: { single: rates.single.ruleId, triple: rates.triple.ruleId, multi: rates.multi.ruleId },
  };
}

const LABEL: Record<PricedMode, string> = { single: '2 Hands', triple: '3 Hands', multi: '4 Hands' };

export async function savePrices(station: { id: string; name: string }, form: PriceForm, f: Fmt) {
  for (const mode of PRICED_MODES) {
    const text = form.prices[mode].trim();
    const ruleId = form.ruleIds[mode];
    const perHour = text ? parseMoney(text, f.decimals) : null;
    const body = (rate: number, active: boolean) => ({
      name: `${station.name} - ${LABEL[mode]}`,
      priority: 10,
      active,
      match: { stationIds: [station.id], modes: [mode] },
      effect: { kind: 'rate', perHour: rate },
    });
    if (perHour != null && perHour >= 0) {
      if (ruleId) await api('PUT', `/api/settings/rules/${ruleId}`, body(perHour, true));
      else await api('POST', '/api/settings/rules', body(perHour, true));
    } else if (mode === 'triple' && !text && ruleId) {
      // Emptied: back to the price between 2 and 4 Hands.
      await api('PUT', `/api/settings/rules/${ruleId}`, body(0, false));
    }
  }
}

/** The shop's prices of a class (its first such device, else the class itself), for a device moving to it. */
export function classPrices(data: SettingsBundle, station: Who & { tier: 'vip' | 'regular' }, tz: string): StationRates | null {
  const { tier } = station;
  const like = data.stations.find((s) => s.id !== station.id && s.type === station.type && (tier === 'vip' ? isOwnVip(s) : s.tier === tier && !isOwnVip(s)));
  if (like) return stationRates(data.rules, like, tz);
  const has = data.rules.some((r) => r.active && (r.match as { tiers?: string[] | null }).tiers?.includes(tier));
  return has ? stationRates(data.rules, { id: '', type: station.type, tier }, tz) : null;
}

export function PriceFields({ idPrefix, form, onChange }: { idPrefix: string; form: PriceForm; onChange: (prices: PriceForm['prices']) => void }) {
  const { t } = useT();
  const f = useFmt();
  const two = parseMoney(form.prices.single || '', f.decimals);
  const four = parseMoney(form.prices.multi || '', f.decimals);
  const between = two != null && four != null ? String(f.toMajor(Math.round((two + four) / 2))) : '';
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {PRICED_MODES.map((m) => (
        <Field key={m} label={t('settings.station.hourPrice', { mode: t(`modes.${m}`) })} htmlFor={`${idPrefix}-${m}`} hint={m === 'triple' && !form.prices.triple ? t('settings.station.tripleAuto') : undefined}>
          <div className="relative flex items-center">
            <Input
              id={`${idPrefix}-${m}`}
              dir="ltr"
              inputMode="decimal"
              className="num pe-12 font-bold"
              placeholder={m === 'triple' ? between : ''}
              value={form.prices[m]}
              onChange={(e) => onChange({ ...form.prices, [m]: e.target.value })}
            />
            <span className="pointer-events-none absolute end-3 text-xs text-muted">{f.currencyLabel}</span>
          </div>
        </Field>
      ))}
    </div>
  );
}

const CHIP: Record<PricedMode, string> = { single: 'bg-accent/10 text-accent', triple: 'bg-st-free/10 text-st-free', multi: 'bg-st-active/10 text-st-active' };

export function RateChips({ rates }: { rates: StationRates }) {
  const { t } = useT();
  const f = useFmt();
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
      {PRICED_MODES.map((m) => (
        <span key={m} className={`rounded px-1.5 py-0.5 font-bold ${CHIP[m]}`}>
          {t(`modes.${m}`)}: {rates[m].perHour != null ? f.moneyC(Math.round(rates[m].perHour)) : '—'}
        </span>
      ))}
    </div>
  );
}

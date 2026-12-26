import type { DayReport } from '@lounge/core';
import { clsx } from 'clsx';
import {
  Banknote,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  CalendarSearch,
  ChevronDown,
  Coffee,
  CreditCard,
  Gamepad2,
  Lock,
  Printer,
  Receipt,
  RotateCcw,
  Wallet,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { TypeIcon } from '../../components/station/status';
import { Button } from '../../components/ui/button';
import { useAction } from '../../components/ui/feedback';
import { post } from '../../lib/api';
import { Card, Input, Money, Num, Row, SectionTitle, Skeleton } from '../../components/ui/primitives';
import { useT, type TKey } from '../../i18n';
import { can, useAuth } from '../../lib/auth';
import { useFmt } from '../../lib/format';
import { useDayReport, useDays, useFloor, useSessionsLog, useWithdrawals } from '../../lib/queries';
import { CafeLog, DailyLog } from './DailyLog';
import { Modal } from '../../components/ui/overlays';
import { EndDayDialog } from './EndDay';
import { MonthlyTab } from './MonthlyTab';
import { RangeTab } from './RangeTab';
import { Stepper } from './Stepper';

type Tab = 'daily' | 'monthly' | 'range';
const TABS: { id: Tab; label: TKey; icon: typeof Receipt }[] = [
  { id: 'daily', label: 'ledger.daily', icon: CalendarDays },
  { id: 'monthly', label: 'ledger.monthly', icon: CalendarRange },
  { id: 'range', label: 'ledger.range', icon: CalendarSearch },
];

/** The ledger ("الجرد"): daily device log + Z report, monthly totals per day, and goods stock. */
export function ReportsPage() {
  const { t } = useT();
  const role = useAuth((s) => s.user?.role);
  const [params, setParams] = useSearchParams();
  // Goods moved to their own page ("المخزون"); old links still land there.
  if (params.get('tab') === 'goods') return <Navigate to="/stock" replace />;
  const tab = (params.get('tab') as Tab) || 'daily';
  const day = params.get('day');
  const month = params.get('month') ?? new Date().toISOString().slice(0, 7);
  const go = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) (v == null ? p.delete(k) : p.set(k, v));
    setParams(p, { replace: true });
  };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-4 md:p-6">
      <div className="no-print flex gap-1 self-start rounded-card border border-line bg-surface-1 p-1 shadow-[var(--shadow-card)]" role="tablist">
        {TABS.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => go({ tab: x.id })}
            className={clsx(
              'flex h-10 items-center gap-2 rounded-control px-4 text-sm font-medium transition-colors',
              tab === x.id ? 'bg-accent text-accent-fg' : 'text-muted hover:bg-surface-2 hover:text-fg',
            )}
          >
            <x.icon className="size-4" />
            {t(x.label)}
          </button>
        ))}
      </div>

      {role === 'owner' && tab === 'daily' && <ResetLedger />}
      {tab === 'daily' && (
        <DailyTab
          day={day}
          onDay={(d) => go({ day: d })}
          // "/reports?end=1" (from the user menu) opens "End the day" directly.
          endRequested={params.get('end') === '1'}
          // One URL update for both: two back-to-back updates would each start from the old URL.
          onEndHandled={() => go({ end: null, day: null })}
        />
      )}
      {tab === 'monthly' && <MonthlyTab month={month} onMonth={(m) => go({ month: m })} onPickDay={(d) => go({ tab: 'daily', day: d })} />}
      {tab === 'range' && (
        <RangeTab from={params.get('from')} to={params.get('to')} onRange={(from, to) => go({ from, to })} onPickDay={(d) => go({ tab: 'daily', day: d })} />
      )}
    </div>
  );
}

/**
 * Daily: step through business days with ‹ ›, see what came in first (total, cash, visa), then
 * which device was booked from when to when, then the details (Z report).
 */
function DailyTab({
  day,
  onDay,
  endRequested,
  onEndHandled,
}: {
  day: string | null;
  onDay: (d: string | null) => void;
  endRequested: boolean;
  onEndHandled: () => void;
}) {
  const { t } = useT();
  const f = useFmt();
  const role = useAuth((s) => s.user?.role);
  const days = useDays();
  const report = useDayReport(day);
  const [closing, setClosing] = useState(false);
  const [printDay, setPrintDay] = useState<string | null>(null);
  const r = report.data;

  useEffect(() => {
    if (!endRequested) return;
    onEndHandled(); // also switches to today
    if (can.isManager(role)) setClosing(true);
  }, [endRequested, onEndHandled, role]);

  // "Print the day's report" after ending it: show that day, then print once its report is loaded.
  useEffect(() => {
    if (!printDay || r?.day !== printDay || report.isFetching) return;
    setPrintDay(null);
    const id = setTimeout(() => window.print(), 400);
    return () => clearTimeout(id);
  }, [printDay, r?.day, report.isFetching]);

  // Business days oldest → newest; ‹ goes back a day, › forward. The open day is "today".
  const list = useMemo(() => [...(days.data ?? [])].sort((a, b) => a.day.localeCompare(b.day)), [days.data]);
  const current = r?.day ?? day;
  const idx = list.findIndex((d) => d.day === current);
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
  const go = (d: { day: string; status: string } | null) => d && onDay(d.status === 'open' ? null : d.day);

  return (
    <>
      <div className="no-print flex flex-wrap items-center gap-3">
        <Stepper
          label={r ? f.date(new Date(`${r.day}T12:00:00Z`).getTime()) : '…'}
          prevLabel={t('ledger.prevDay')}
          nextLabel={t('ledger.nextDay')}
          onPrev={prev ? () => go(prev) : undefined}
          onNext={next ? () => go(next) : undefined}
        />
        {r && (
          <span
            data-status={r.status === 'open' ? 'free' : 'off'}
            className="st-soft inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
          >
            {r.status === 'open' ? <CalendarCheck className="size-3.5" /> : <Lock className="size-3.5" />}
            {r.status === 'open' ? t('reports.open') : r.auto ? t('reports.autoClosed') : t('reports.closed')}
          </span>
        )}
        {r && role === 'owner' && <RedateDay key={r.day} day={r.day} onMoved={(to) => r.status !== 'open' && onDay(to)} />}
        {r && r.status !== 'open' && (
          <Button variant="ghost" size="sm" onClick={() => onDay(null)}>
            {t('common.today')}
          </Button>
        )}
        <div className="flex-1" />
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
          {t('common.print')}
        </Button>
        {r?.status === 'open' && can.isManager(role) && (
          <Button variant="primary" icon={<Lock className="size-4" />} onClick={() => setClosing(true)}>
            {t('reports.closeDay')}
          </Button>
        )}
      </div>

      {report.isLoading || !r ? (
        <div className="grid gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
          <Skeleton className="h-64 md:col-span-4" />
        </div>
      ) : (
        <>
          <DaySummary r={r} />
          <DailyLog day={r.day} isOpenDay={r.status === 'open'} />
          <CafeLog day={r.day} isOpenDay={r.status === 'open'} />
          <ReportView r={r} />
        </>
      )}

      {r && closing && (
        <EndDayDialog
          report={r}
          onClose={() => setClosing(false)}
          onPrintDay={(d) => {
            setClosing(false);
            onDay(d);
            setPrintDay(d);
          }}
        />
      )}
      <p className="print-only text-center text-xs">{f.dateTime(Date.now())}</p>
    </>
  );
}

/**
 * What the owner asks first, in one look: what the day earned (cash and visa), then the two counts side
 * by side — play time, and the cafeteria with what went to devices and what was sold directly.
 */
function DaySummary({ r }: { r: DayReport }) {
  const { t } = useT();
  const f = useFmt();
  const log = useSessionsLog(r.day);
  const floor = useFloor();
  const devices = (log.data ?? []).filter((x) => !x.counter && !x.carried).length + (r.status === 'open' ? r.openSessions.count : 0);
  const taken = useWithdrawals(r.day).data ?? [];
  const takenTotal = taken.reduce((a, w) => a + w.amount, 0);
  const direct = (log.data ?? []).filter((x) => x.counter).reduce((a, x) => a + x.itemsTotal, 0);
  // What devices still open have so far: not in the day's numbers until they are paid.
  const openCafe = r.status === 'open' ? (floor.data?.sessions ?? []).reduce((a, x) => a + x.itemsTotal - (x.carried?.items ?? 0), 0) : 0;
  const openPlay = r.status === 'open' ? Math.max(0, r.openSessions.runningValue - openCafe) : 0;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4">
      <Card className="relative overflow-hidden p-5 sm:max-lg:col-span-2">
        <span aria-hidden className="absolute inset-y-0 start-0 w-1 bg-accent" />
        <div className="text-sm text-muted">{t('ledger.dayProfit')}</div>
        <Money value={r.revenue.total} currency className="mt-2 text-4xl font-semibold tracking-tight" />
        <div className="mt-1.5 text-xs text-faint">
          {t('ledger.devicesPlayed', { n: devices })} · <Num>{r.revenue.bills}</Num> {t('reports.bills')}
          {r.revenue.discounts > 0 && (
            <>
              {' · '}
              {t('reports.discounts')} <Money value={r.revenue.discounts} />
            </>
          )}
        </div>
        {r.status === 'open' && r.openSessions.runningValue > 0 && (
          <div className="mt-2 text-xs text-st-reserved">{t('reports.runningNow', { amount: f.money(r.openSessions.runningValue) })}</div>
        )}
        <div className="mt-3 border-t border-line pt-2">
          <Row className="!py-0.5" label={<span className="flex items-center gap-2"><Banknote className="size-4" />{t('checkout.cash')}</span>} value={<Money value={r.payments.byMethod.cash ?? 0} className="font-semibold text-fg" />} />
          <Row className="!py-0.5" label={<span className="flex items-center gap-2"><CreditCard className="size-4" />{t('checkout.card')}</span>} value={<Money value={r.payments.byMethod.card ?? 0} className="font-semibold text-fg" />} />
        </div>
      </Card>
      <Card className="flex flex-col p-5">
        <div className="flex items-center gap-2 text-sm text-muted"><Gamepad2 className="size-4" /> {t('ledger.playCount')}</div>
        <Money value={r.revenue.time} currency className="mt-2 text-3xl font-semibold" />
        <Row className="mt-2 !py-0.5" label={t('ledger.devicesLabel')} value={<Num className="font-semibold text-fg">{devices}</Num>} />
        {openPlay > 0 && <div className="mt-auto pt-2 text-xs text-st-reserved">{t('ledger.openNow', { amount: f.money(openPlay) })}</div>}
      </Card>
      <Card className="flex flex-col p-5">
        <div className="flex items-center gap-2 text-sm text-muted"><Coffee className="size-4" /> {t('reports.products')}</div>
        <Money value={r.revenue.items} currency className="mt-2 text-3xl font-semibold" />
        <Row className="mt-2 !py-0.5" label={t('ledger.cafeDevices')} value={log.data ? <Money value={r.revenue.items - direct} className="font-semibold text-fg" /> : '…'} />
        <Row className="!py-0.5" label={t('ledger.cafeDirect')} value={log.data ? <Money value={direct} className="font-semibold text-fg" /> : '…'} />
        {openCafe > 0 && <div className="mt-auto pt-2 text-xs text-st-reserved">{t('ledger.openNow', { amount: f.money(openCafe) })}</div>}
      </Card>
      {taken.length > 0 && (
      <Card className="flex flex-col justify-center gap-2 p-5">
        {(
          <div data-status="ending" className="tint mt-1 flex flex-col gap-1 rounded-control border p-2.5 text-sm">
            <Row className="!py-0" label={<span className="font-semibold">{t('ledger.accountantTook')}</span>} value={<Money value={takenTotal} className="font-semibold" />} />
            {taken.map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-2 text-xs text-muted">
                <span className="truncate">
                  <span className="tabular-nums">{f.time(w.createdAt)}</span>
                  {w.note && <span> · {w.note}</span>}
                </span>
                <Money value={w.amount} />
              </div>
            ))}
          </div>
        )}
      </Card>
      )}
    </div>
  );
}

/**
 * The cafeteria's count: every product sold that day (all of them, not just the best sellers), then what
 * devices still open have taken — those join the count when they are paid, and must not look missing.
 */
function CafeCount({ r }: { r: DayReport }) {
  const { t } = useT();
  const floor = useFloor();
  const open = useMemo(() => {
    const by = new Map<string, { name: string; qty: number; amount: number }>();
    if (r.status !== 'open') return [];
    for (const i of (floor.data?.sessions ?? []).flatMap((s) => s.items ?? [])) {
      const cur = by.get(i.name) ?? { name: i.name, qty: 0, amount: 0 };
      by.set(i.name, { name: i.name, qty: cur.qty + i.qty, amount: cur.amount + i.amount });
    }
    return [...by.values()].sort((a, b) => b.amount - a.amount);
  }, [r.status, floor.data]);
  const line = (key: string, p: { name: string; qty: number; amount: number }) => (
    <Row key={key} label={<span><Num className="text-faint">{p.qty}×</Num> {p.name}</span>} value={<Money value={p.amount} />} />
  );
  const total = (label: string, list: { qty: number; amount: number }[]) => (
    <Row
      strong
      label={<span>{label} · <Num>{list.reduce((a, p) => a + p.qty, 0)}</Num> {t('reports.pieces')}</span>}
      value={<Money value={list.reduce((a, p) => a + p.amount, 0)} />}
    />
  );
  return (
    <>
      <SectionTitle>{t('reports.productsSold')}</SectionTitle>
      {r.products.length === 0 ? (
        <p className="text-sm text-faint">{t('reports.noData')}</p>
      ) : (
        <>
          {r.products.map((p) => line(p.productId, p))}
          <div className="my-2 h-px bg-line" />
          {total(t('reports.soldPaid'), r.products)}
        </>
      )}
      {open.length > 0 && (
        <div className="mt-3 rounded-control bg-surface-2 px-3 py-2">
          <div className="text-xs font-medium text-muted">{t('reports.onOpenDevices')}</div>
          {open.map((p) => line(p.name, p))}
          {total(t('common.total'), open)}
        </div>
      )}
    </>
  );
}

/** The rest of the Z report: busiest devices and best sellers up front; the rarely needed parts on request. */
function ReportView({ r }: { r: DayReport }) {
  const { t, tk } = useT();
  const f = useFmt();
  const [more, setMore] = useState(false);
  const role = useAuth((s) => s.user?.role);
  const maxStation = Math.max(1, ...r.stations.map((s) => s.amount));

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <SectionTitle>{t('reports.stations')}</SectionTitle>
          {r.stations.length === 0 ? (
            <p className="text-sm text-faint">{t('reports.noData')}</p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {r.stations.map((s) => (
                <div key={s.stationId} className="grid grid-cols-[96px_1fr_auto] items-center gap-3 text-sm">
                  <span className="flex items-center gap-2 truncate">
                    <TypeIcon type={s.type} className="size-4 text-muted" />
                    <span className="num font-medium">{s.name}</span>
                  </span>
                  <div className="h-2.5 overflow-hidden rounded-full bg-surface-3">
                    <div className={clsx('h-full rounded-full', s.tier === 'vip' ? 'bg-vip' : 'bg-accent')} style={{ width: `${(s.amount / maxStation) * 100}%` }} />
                  </div>
                  <span className="flex items-baseline gap-2">
                    <Num className="text-xs text-faint">{t('reports.minutes', { n: s.minutes })}</Num>
                    <Money value={s.amount} className="w-20 justify-end font-medium" />
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <CafeCount r={r} />
          {r.voids.count > 0 && (
            <div className="mt-3 flex items-center justify-between rounded-control bg-danger/8 px-3 py-2 text-sm text-danger">
              <span>
                {t('reports.voids')} (<Num>{r.voids.count}</Num>)
              </span>
              <Money value={r.voids.amount} />
            </div>
          )}
        </Card>
      </div>

      <button
        type="button"
        onClick={() => setMore((v) => !v)}
        aria-expanded={more}
        className="no-print flex items-center justify-center gap-2 self-center rounded-full border border-line bg-surface-1 px-4 py-2 text-sm font-medium text-muted shadow-[var(--shadow-card)] hover:text-fg"
      >
        {more ? t('ledger.lessDetails') : t('ledger.moreDetails')}
        <ChevronDown className={clsx('size-4 transition-transform', more && 'rotate-180')} />
      </button>

      {/* Always printed; on screen only when asked for. */}
      <div className={clsx('flex-col gap-6', more ? 'flex' : 'hidden print:flex')}>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <SectionTitle>{t('reports.payments')}</SectionTitle>
            <Row label={<span className="flex items-center gap-2"><Banknote className="size-4" />{t('checkout.cash')}</span>} value={<Money value={r.payments.byMethod.cash ?? 0} />} />
            <Row label={<span className="flex items-center gap-2"><CreditCard className="size-4" />{t('checkout.card')}</span>} value={<Money value={r.payments.byMethod.card ?? 0} />} />
            <Row muted label={t('reports.deposits')} value={<Money value={r.payments.deposits} />} />
            <Row muted label={t('reports.refunds')} value={<span>−<Money value={r.payments.refunds} /></span>} />
            <div className="my-2 h-px bg-line" />
            <Row strong label={t('reports.net')} value={<Money value={r.payments.net} currency />} />
          </Card>

        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <SectionTitle>{t('reports.reservations')}</SectionTitle>
            <Row label={t('common.total')} value={<Num>{r.reservations.total}</Num>} />
            <Row label={t('reports.completed')} value={<Num>{r.reservations.completed}</Num>} />
            <Row label={t('reports.cancelled')} value={<Num>{r.reservations.cancelled}</Num>} />
            <Row label={t('reports.noShows')} value={<Num>{r.reservations.noShows}</Num>} />
            <Row label={t('reports.fees')} value={<Money value={r.reservations.fees} />} />
            {r.openSessions.count > 0 && (
              <div className="mt-3 rounded-control bg-surface-2 px-3 py-2 text-sm">
                {t('reports.openSessions')}: <Num className="font-semibold">{r.openSessions.count}</Num> · {t('reports.runningValue')} <Money value={r.openSessions.runningValue} />
              </div>
            )}
          </Card>
        </div>

        {r.stock.length > 0 && (
          <Card className="p-5">
            <SectionTitle>{t('reports.stock')}</SectionTitle>
            <table className="w-full text-sm">
              <thead className="text-xs text-faint">
                <tr>
                  <th className="py-1 text-start font-medium">{t('settings.product.name')}</th>
                  <th className="py-1 text-end font-medium">{t('reports.systemQty')}</th>
                  <th className="py-1 text-end font-medium">{t('reports.counted')}</th>
                  <th className="py-1 text-end font-medium">{t('shift.variance')}</th>
                </tr>
              </thead>
              <tbody>
                {r.stock.map((s) => (
                  <tr key={s.productId} className="border-t border-line">
                    <td className="py-2">{s.name}</td>
                    <td className="num py-2 text-end">{s.expected}</td>
                    <td className="num py-2 text-end">{s.counted}</td>
                    <td className={clsx('num py-2 text-end font-semibold', s.variance < 0 ? 'text-danger' : s.variance > 0 ? 'text-st-ending' : 'text-st-free')}>
                      {s.variance > 0 ? `+${s.variance}` : s.variance}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
      <p className="text-center text-xs text-faint">
        {tk('status', r.status === 'open' ? 'active' : 'ended')} · {f.dateTime(r.generatedAt)}
      </p>
    </div>
  );
}

/** Owner only: a day carries the wrong date. Moves it, with everything booked on it, to the right one. */
function RedateDay({ day, onMoved }: { day: string; onMoved: (to: string) => void }) {
  const { t } = useT();
  const { busy, run } = useAction();
  const [to, setTo] = useState<string | null>(null);
  const save = async () => {
    if (!to || !(await run(() => post('/api/days/redate', { from: day, day: to }), { success: t('ledger.redateDone') }))) return;
    setTo(null);
    onMoved(to);
  };
  return (
    <>
      <Button variant="ghost" size="sm" icon={<CalendarDays className="size-4" />} onClick={() => setTo(day)}>
        {t('ledger.redate')}
      </Button>
      <Modal
        open={to !== null}
        onOpenChange={(o) => !o && setTo(null)}
        title={t('ledger.redateTitle')}
        size="sm"
        footer={
          <Button variant="primary" size="lg" block loading={busy} disabled={!to || to === day} onClick={save}>
            {t('common.save')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm leading-relaxed text-muted">{t('ledger.redateBody')}</p>
          <Input type="date" value={to ?? ''} onChange={(e) => setTo(e.target.value)} aria-label={t('ledger.redateTitle')} />
        </div>
      </Modal>
    </>
  );
}

/** Owner only: start the ledger from zero. Everything so far is hidden (not deleted); the devices are untouched. */
function ResetLedger() {
  const { t } = useT();
  const { busy, run } = useAction();
  const [asking, setAsking] = useState(false);
  const [word, setWord] = useState('');
  const confirm = async () => {
    const ok = await run(() => post('/api/ledger/reset', { confirm: true }), { success: t('ledger.resetDone') });
    if (ok) {
      setAsking(false);
      setWord('');
    }
  };
  return (
    <div className="no-print">
      <Button variant="ghost" size="sm" className="text-danger" icon={<RotateCcw className="size-4" />} onClick={() => setAsking(true)}>
        {t('ledger.reset')}
      </Button>
      <Modal
        open={asking}
        onOpenChange={setAsking}
        title={t('ledger.resetTitle')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" size="lg" onClick={() => setAsking(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" size="lg" loading={busy} disabled={word.trim() !== t('ledger.resetWord')} onClick={confirm}>
              {t('ledger.reset')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm leading-relaxed text-muted">{t('ledger.resetBody')}</p>
          <Input value={word} onChange={(e) => setWord(e.target.value)} placeholder={t('ledger.resetType', { word: t('ledger.resetWord') })} aria-label={t('ledger.resetType', { word: t('ledger.resetWord') })} />
        </div>
      </Modal>
    </div>
  );
}

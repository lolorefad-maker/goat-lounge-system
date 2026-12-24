import { offersMode, playModes, type DeviceKind } from '@lounge/core';
import { clsx } from 'clsx';
import { Banknote, CircleCheck, Clock, Coffee, Edit2, Gamepad2, Hourglass, Pause, Play, Plus, SlidersHorizontal, Smartphone, Square, Timer, User, Users, UsersRound, type LucideIcon } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { LiveTime } from '../../components/station/LiveTime';
import { TypeIcon } from '../../components/station/status';
import { toastError } from '../../components/ui/feedback';
import { Money, Num } from '../../components/ui/primitives';
import { useT } from '../../i18n';
import { post } from '../../lib/api';
import { useFmt } from '../../lib/format';
import { isVip, type StationView } from '../../lib/live';
import type { FloorSession, Station } from '../../lib/types';
import { cellFx } from './SheetFormatBar';
import type { ColFormat, SheetCol } from './sheetFormat';
import { isSlot } from './shownName';
import { SHEET_NAME_MAX, useSheetNames } from './sheetNames';

/** How each play mode looks in the sheet and in the start window. */
export const MODE_LOOK: Record<string, { short: string; icon: LucideIcon; solid: string; on: string; text: string }> = {
  single: { short: '2', icon: User, solid: 'bg-blue-600', on: 'border-blue-600 bg-blue-500/10 ring-2 ring-blue-500/30', text: 'text-blue-600' },
  triple: { short: '3', icon: UsersRound, solid: 'bg-teal-600', on: 'border-teal-600 bg-teal-500/10 ring-2 ring-teal-500/30', text: 'text-teal-600' },
  multi: { short: '4', icon: Users, solid: 'bg-purple-600', on: 'border-purple-600 bg-purple-500/10 ring-2 ring-purple-500/30', text: 'text-purple-600' },
  gta6: { short: 'GTA', icon: Gamepad2, solid: 'bg-amber-600', on: 'border-amber-600 bg-amber-500/15 ring-2 ring-amber-500/30', text: 'text-amber-600' },
  standard: { short: '•', icon: Gamepad2, solid: 'bg-blue-600', on: 'border-blue-600 bg-blue-500/10 ring-2 ring-blue-500/30', text: 'text-blue-600' },
};

export interface RowActions {
  start: (station: Station) => void;
  cafe: (session: FloorSession, stationName: string) => void;
  settle: (sessionId: string, stationName: string, method: 'cash' | 'card') => void;
  customer: (session: FloorSession) => void;
  adjust: (session: FloorSession, stationName: string) => void;
  pause: (view: StationView) => void;
  end: (sessionId: string) => void;
  mode: (sessionId: string, mode: string) => void;
  details: (view: StationView) => void;
}

/**
 * The name the cashier types for a device today. The name decides the price at once: "VIP" the
 * VIP one, "VR" the VR one, any other name the regular one (the server decides it, so every screen and the bill agree).
 */
function NameInput({ station, day, canManage }: { station: Station; day: string; canManage: boolean }) {
  const { t } = useT();
  const value = useSheetNames((st) => (st.day === day ? (st.names[station.id] ?? '') : ''));
  const setName = useSheetNames((st) => st.setName);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Typed here and not yet told to the server. */
  const pending = useRef<string | null>(null);

  const send = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const name = pending.current;
    pending.current = null;
    if (name === null || !canManage) return;
    try {
      const r = await post<{ kind: DeviceKind }>(`/api/stations/${station.id}/name`, { name: name.trim() });
      if (r.kind !== station.kind) toast.success(t(`kindNow.${r.kind}`, { name: name.trim() || station.name }));
    } catch (err) {
      toastError(err);
    }
  };
  const latest = useRef(send);
  latest.current = send;
  // A name typed here that the server never got (typed offline, or before it kept names) is sent once.
  const unsent = canManage && !!value.trim() && station.typedName === null;
  useEffect(() => {
    if (!unsent) return;
    pending.current ??= useSheetNames.getState().names[station.id] ?? null;
    timer.current ??= setTimeout(() => void latest.current(), 700);
  }, [unsent, station.id]);
  // Leaving the page right after typing still sends it.
  useEffect(() => () => void latest.current(), []);

  return (
    <input
      type="text"
      value={value}
      onChange={(e) => {
        setName(day, station.id, e.target.value);
        pending.current = e.target.value;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void latest.current(), 700);
      }}
      onBlur={() => void send()}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      maxLength={SHEET_NAME_MAX}
      placeholder={t('sheetNames.placeholder')}
      aria-label={t('sheetNames.label', { name: station.name })}
      title={t('sheetNames.hint')}
      className="w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 py-1 text-sm font-bold text-fg placeholder:font-normal placeholder:text-faint hover:border-line focus:border-accent focus:bg-surface-1 focus:outline-none"
    />
  );
}

/** One device in the floor sheet. Memoized: it redraws when its own device changes, not with the clock. */
export const SheetRow = memo(function SheetRow({
  view: v,
  index,
  day,
  rate,
  canManage,
  colFormats,
  selCol,
  on,
}: {
  view: StationView;
  index: number;
  day: string;
  rate: string;
  canManage: boolean;
  colFormats: Partial<Record<SheetCol, ColFormat>>;
  selCol: SheetCol | null;
  on: RowActions;
}) {
  const { t, tk } = useT();
  const f = useFmt();
  const s = v.station;
  const session = v.session;
  const isRunning = !!session;
  const hasSession = !!session;
  const fx = (col: SheetCol) => cellFx(colFormats[col], selCol === col);
  const nameOf = () => {
    const names = useSheetNames.getState();
    return (names.day === day && names.names[s.id]?.trim()) || s.called || s.name;
  };

  const playCost = v.bill?.total ?? 0;
  const cafeCost = session?.itemsTotal ?? 0;
  const totalCost = playCost + cafeCost;
  const currentMode = session?.segments.at(-1)?.mode ?? 'single';
  const switchModes = [...playModes(s.modes), ...(offersMode(s.modes, 'gta6') ? ['gta6'] : [])];
  if (!switchModes.includes(currentMode)) switchModes.unshift(currentMode);

  return (
    <tr
      className={clsx(
        'transition-colors hover:bg-surface-2/60',
        isRunning ? 'bg-surface-1' : 'bg-surface-1/40',
        v.status === 'overtime' && 'bg-rose-500/5',
        v.status === 'ending' && 'bg-amber-500/5',
      )}
    >
      {/* Column A: Row Number */}
      <td {...fx('A')} className="border-e border-line-strong px-2 py-2.5 text-center font-mono sheet-text-11 text-faint">
        {index}
      </td>

      {/* Column B: Station Name & Info */}
      <td {...fx('B')} className="border-e border-line-strong px-2 py-1.5">
        <div className="flex items-center gap-1.5">
          <TypeIcon type={s.type} className="size-4 shrink-0 text-muted" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              {/* The cashier types the device's name: empty at the start of each day */}
              <NameInput station={s} day={day} canManage={canManage} />
              {isVip(s) && (
                <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.2 sheet-text-9 font-bold text-amber-600 dark:text-amber-400">
                  VIP
                </span>
              )}
            </div>
            <div className="truncate ps-1.5 sheet-text-10 text-faint">
              {/* A row is not reserved for what the settings call it: played as something else, it is just a number. */}
              {isSlot(s) || (s.own && s.own.kind !== s.kind) ? (
                <span>{t('sheetNames.slot', { n: index })}</span>
              ) : (
                <>
                  <span className="font-mono">{s.name}</span>
                  {s.zone ? <span> · {s.zone}</span> : null}
                </>
              )}
              <span className="font-mono"> · {rate}</span>
            </div>
          </div>
        </div>
      </td>

      {/* Column C: Status Badge */}
      <td {...fx('C')} className="border-e border-line-strong px-2 py-2 text-center">
        <span
          className={clsx(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 sheet-text-11 font-semibold',
            v.status === 'free' && 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
            v.status === 'active' && 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
            v.status === 'paused' && 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
            v.status === 'ending' && 'bg-amber-500/20 text-amber-600 dark:text-amber-400',
            v.status === 'overtime' && 'bg-rose-500/20 text-rose-600 dark:text-rose-400',
          )}
        >
          {v.status === 'free' && <CircleCheck className="size-3" />}
          {v.status === 'active' && <Gamepad2 className="size-3" />}
          {v.status === 'paused' && <Pause className="size-3" />}
          {v.status === 'ending' && <Hourglass className="size-3" />}
          {v.status === 'overtime' && <Timer className="size-3" />}
          <span>
            {v.status === 'free'
              ? 'متاح'
              : v.status === 'active'
                ? 'يلعب'
                : v.status === 'paused'
                  ? 'متوقف'
                  : v.status === 'ending'
                    ? 'ينتهي قريباً'
                    : v.status === 'overtime'
                      ? 'وقت إضافي'
                      : v.status}
          </span>
        </span>
      </td>

      {/* Column D: Customer */}
      <td {...fx('D')} className="border-e border-line-strong px-3 py-2">
        {session?.customer ? (
          <div className="flex items-center justify-between gap-1">
            <div>
              <div className="font-medium text-fg">{session.customer.name || 'عميل'}</div>
              <div className="font-mono sheet-text-10 text-muted">+{session.customer.phone}</div>
            </div>
            {canManage && (
              <button
                onClick={() => on.customer(session)}
                className="rounded p-1 text-faint hover:bg-surface-2 hover:text-fg"
                title="تعديل العميل"
              >
                <Edit2 className="size-3" />
              </button>
            )}
          </div>
        ) : session ? (
          <button
            onClick={() => on.customer(session)}
            className="flex min-h-7 items-center gap-1 whitespace-nowrap sheet-text-11 text-muted hover:text-accent"
          >
            <User className="size-3" />
            <span>{session.label ? session.label : '+ إضافة اسم/رقم'}</span>
          </button>
        ) : (
          <span className="text-faint">-</span>
        )}
      </td>

      {/* Column E: Start Cell (بدء اللعب مع خيار 2 Hands / 4 Hands) */}
      <td {...fx('E')} className="border-e border-line-strong px-2 py-1.5 text-center bg-emerald-500/5">
        {isRunning ? (
          <div className="flex flex-col items-center justify-center gap-1">
            {/* Play mode: the current one in full, the others one tap away */}
            <div className="flex items-center gap-0.5">
              {switchModes.map((m) => {
                const look = MODE_LOOK[m] ?? MODE_LOOK.single!;
                const current = m === currentMode;
                if (!current && !canManage) return null;
                return (
                  <button
                    key={m}
                    type="button"
                    data-solid={current ? '' : undefined}
                    disabled={current}
                    onClick={() => on.mode(session.id, m)}
                    title={current ? tk('modes', m) : t('session.changeMode', { mode: tk('modes', m) })}
                    aria-label={current ? tk('modes', m) : t('session.changeMode', { mode: tk('modes', m) })}
                    className={clsx(
                      'inline-flex min-h-6 items-center gap-1 whitespace-nowrap rounded px-1.5 sheet-text-10 font-bold',
                      current ? clsx('text-white', look.solid) : 'border border-line bg-surface-2 text-muted hover:border-accent hover:text-accent',
                    )}
                  >
                    {current && <look.icon className="size-3" />}
                    <bdi dir="ltr">{current ? tk('modes', m) : look.short}</bdi>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 font-mono font-bold text-fg">
              <span className="text-sm">
                <LiveTime session={session}>{(l) => f.duration(l.playedMs)}</LiveTime>
              </span>
              {canManage && (
                <button
                  onClick={() => on.pause(v)}
                  className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-fg"
                  title={v.status === 'paused' ? 'استئناف' : 'إيقاف مؤقت'}
                >
                  {v.status === 'paused' ? <Play className="size-3 text-emerald-600" /> : <Pause className="size-3 text-amber-600" />}
                </button>
              )}
              {canManage && (
                <button
                  onClick={() => on.adjust(session, nameOf())}
                  className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-accent transition-colors"
                  title="تعديل وقت اللعب (في حال بلشوا قبل أو حابب تعدل الدقائق)"
                >
                  <Clock className="size-3 text-amber-600" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => canManage && on.adjust(session, nameOf())}
              className="sheet-text-10 text-muted hover:text-accent flex items-center gap-0.5 transition-colors cursor-pointer"
              title="اضغط لتعديل وقت البدء أو الدقائق"
            >
              <span>بدء: {f.time(session.startedAt)}</span>
              <Edit2 className="size-2.5 opacity-60" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-center py-1">
            <button
              type="button"
              onClick={() => on.start(s)}
              data-solid
              className="inline-flex min-h-8 whitespace-nowrap items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-4 text-xs font-black text-white shadow-sm hover:bg-emerald-700 active:scale-95 transition-all"
              title="بدء تشغيل الجهاز واختيار نوع اللعبة (2 Hands / 3 Hands / 4 Hands / GTA 6)"
            >
              <Play className="size-3.5 fill-current" />
              <span>بدء اللعب ⏱️</span>
            </button>
          </div>
        )}
      </td>

      {/* Column F: Cafeteria (كافيتريا بين البدء والإنهاء بخط عريض وواضح) */}
      <td {...fx('F')} className="border-e border-line-strong px-2.5 py-1.5 bg-amber-500/10 dark:bg-amber-500/15">
        {hasSession ? (
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => on.cafe(session, nameOf())}
              className="inline-flex min-h-8 whitespace-nowrap flex-1 items-center justify-center gap-1.5 rounded-md border-2 border-amber-500/70 bg-amber-500/25 px-2.5 text-xs font-black text-amber-950 dark:text-amber-100 hover:bg-amber-500/40 active:scale-95 transition-all shadow-xs"
              title="فتح قائمة الكافيتريا لاختيار الطلبات"
            >
              <Coffee className="size-4 text-amber-700 dark:text-amber-300 stroke-[2.5]" />
              <span className="font-black text-xs tracking-wide">كافيتريا</span>
              <Plus className="size-3.5 stroke-[3]" />
            </button>

            {session.itemsCount > 0 && (
              <span
                onClick={() => on.cafe(session, nameOf())}
                className="cursor-pointer rounded-md bg-amber-500/35 border-2 border-amber-500/60 px-2 py-0.5 font-mono text-xs font-black text-amber-950 dark:text-amber-100 hover:underline shrink-0 shadow-xs"
                title="عرض الطلبات الحالية"
              >
                <Num>{session.itemsCount}</Num> طلب
              </span>
            )}
          </div>
        ) : (
          <button
            onClick={() => {
              toast.info('قم ببدء الجهاز أولاً لإضافة طلبات كافيتريا إليه أو افتح صفحة الكافيتيريا للبيع المباشر');
            }}
            className="inline-flex min-h-8 whitespace-nowrap w-full items-center justify-center gap-1.5 rounded-md border-2 border-dashed border-amber-500/40 text-xs font-black text-muted/70 hover:text-fg hover:border-amber-500/70"
          >
            <Coffee className="size-3.5 opacity-50" />
            <span className="font-black text-xs">كافيتريا</span>
          </button>
        )}
      </td>

      {/* Column G: End Cell (إنهاء اللعب) */}
      <td {...fx('G')} className="border-e border-line-strong px-2 py-1.5 text-center bg-rose-500/5">
        {isRunning ? (
          <button
            onClick={() => on.end(session.id)}
            data-solid
            className="inline-flex min-h-7 whitespace-nowrap items-center gap-1 rounded bg-rose-600 px-3 sheet-text-11 font-bold text-white shadow-sm hover:bg-rose-700 active:scale-95 transition-all"
            title="إنهاء: ادفع أو انسى"
          >
            <Square className="size-3 fill-current" />
            <span>إنهاء ⏹️</span>
          </button>
        ) : (
          <span className="text-faint">-</span>
        )}
      </td>

      {/* Column H: Play Cost (حساب اللعب) */}
      <td {...fx('H')} className="border-e border-line-strong px-3 py-2 text-end font-mono font-semibold">
        {hasSession ? <Money value={playCost} /> : <span className="text-faint">0.00</span>}
        {/* What the time is billed as (hour rule: 5 min → 1 h, 1:21 → 2 h) */}
        {hasSession && v.bill && Math.round(v.bill.billableMs / 60_000) !== Math.round(v.bill.playedMs / 60_000) && (
          <div className="mt-0.5 whitespace-nowrap font-sans sheet-text-10 font-medium text-muted">
            {t('sheetPay.billedAs', { d: f.span(v.bill.billableMs) })}
          </div>
        )}
      </td>

      {/* Column I: Cafeteria Cost (حساب الكافيتريا) */}
      <td {...fx('I')} className="border-e border-line-strong px-3 py-2 text-end font-mono font-bold text-amber-700 dark:text-amber-400">
        {hasSession && cafeCost > 0 ? <Money value={cafeCost} /> : <span className="text-faint">0.00</span>}
      </td>

      {/* Column J: Total Bill (المجموع الكلي - يحسب لحاله) */}
      <td {...fx('J')} className="border-e border-line-strong px-3 py-2 text-end font-mono font-black text-sm bg-accent/10 text-accent">
        {hasSession ? <Money value={totalCost} /> : <span className="text-faint">0.00</span>}
      </td>

      {/* Column K: Payment type (كاش / كليك) — pays the whole bill and closes it */}
      <td {...fx('K')} className="border-e border-line-strong px-2 py-1.5">
        {hasSession ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-solid
              onClick={() => on.settle(session.id, nameOf(), 'cash')}
              className="inline-flex min-h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md bg-emerald-600 px-2 text-xs font-bold text-white shadow-sm transition-all hover:bg-emerald-700 active:scale-95"
              title={t('sheetPay.payCash')}
            >
              <Banknote className="size-3.5" />
              <span>{t('sheetPay.cash')}</span>
            </button>
            <button
              type="button"
              data-solid
              onClick={() => on.settle(session.id, nameOf(), 'card')}
              className="inline-flex min-h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md bg-sky-600 px-2 text-xs font-bold text-white shadow-sm transition-all hover:bg-sky-700 active:scale-95"
              title={t('sheetPay.payCliq')}
            >
              <Smartphone className="size-3.5" />
              <span>{t('sheetPay.cliq')}</span>
            </button>
          </div>
        ) : (
          <span className="text-faint">-</span>
        )}
      </td>

      {/* Column L: Actions */}
      <td {...fx('L')} className="px-2 py-1.5 text-center">
        <div className="flex items-center justify-center gap-1">
          <button
            onClick={() => on.details(v)}
            className="rounded border border-line bg-surface-2 p-1.5 text-muted hover:border-accent hover:text-accent active:scale-95 transition-all"
            title="فتح تفاصيل الجهاز والتحكم المتقدم"
          >
            <SlidersHorizontal className="size-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
});

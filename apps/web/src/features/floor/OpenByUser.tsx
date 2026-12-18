import { UserRound } from 'lucide-react';
import { useMemo } from 'react';
import { Num } from '../../components/ui/primitives';
import { useT } from '../../i18n';
import type { Floor } from '../../lib/types';

/** How many devices each staff member has open right now ("أحمد · 3 أجهزة"). */
export function OpenByUser({ floor }: { floor: Floor }) {
  const { t } = useT();
  const counts = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    for (const s of floor.sessions) {
      if (s.status !== 'running') continue;
      const key = s.openedBy?.id ?? 'system';
      const name = s.openedBy?.name ?? t('openByUser.system');
      const cur = m.get(key) ?? { name, n: 0 };
      cur.n += 1;
      m.set(key, cur);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [floor.sessions, t]);

  if (!counts.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label={t('openByUser.title')} title={t('openByUser.title')}>
      {counts.map((c) => (
        <span
          key={c.name}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-1 px-3.5 text-sm font-medium text-muted shadow-[var(--shadow-card)]"
        >
          <UserRound className="size-4" />
          <span className="text-fg">{c.name}</span>
          <span data-status="active" className="st-soft grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold">
            <Num>{c.n}</Num>
          </span>
          {t('openByUser.devices')}
        </span>
      ))}
    </div>
  );
}

import { useCallback } from 'react';
import { useT } from '../../i18n';
import type { Floor, Station } from '../../lib/types';
import { useSheetNames } from './sheetNames';

/** Set as VIP or VR in the settings. The floor reserves no row for that, so its settings name says nothing there. */
export const isSlot = (s: Station) => !!s.own && s.own.kind !== 'regular';

/** What a device is called on the floor: the name typed today, else its own name — or just its row number (`isSlot`). */
export function useShownName(floor: Floor | undefined): (stationId: string | undefined) => string {
  const { t } = useT();
  const names = useSheetNames((st) => (floor && st.day === floor.day ? st.names : null));
  const stations = floor?.stations;
  return useCallback(
    (id) => {
      const rows = (stations ?? []).filter((s) => s.active);
      const s = stations?.find((x) => x.id === id);
      if (!s) return '';
      return names?.[s.id]?.trim() || (isSlot(s) && rows.includes(s) ? t('sheetNames.slot', { n: rows.indexOf(s) + 1 }) : s.name);
    },
    [names, stations, t],
  );
}

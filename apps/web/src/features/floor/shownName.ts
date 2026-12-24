import { useCallback } from 'react';
import type { Floor, Station } from '../../lib/types';
import { useSheetNames } from './sheetNames';

/** Set as VIP or VR in the settings. The floor reserves no row for that, so its settings name says nothing there. */
export const isSlot = (s: Station) => !!s.own && s.own.kind !== 'regular';

/** What a device is called on the floor: the name typed here, else what the server calls it (the ledger's name). */
export function useShownName(floor: Floor | undefined): (stationId: string | undefined) => string {
  const names = useSheetNames((st) => (floor && st.day === floor.day ? st.names : null));
  const stations = floor?.stations;
  return useCallback(
    (id) => {
      const s = stations?.find((x) => x.id === id);
      return s ? names?.[s.id]?.trim() || s.called || s.name : '';
    },
    [names, stations],
  );
}

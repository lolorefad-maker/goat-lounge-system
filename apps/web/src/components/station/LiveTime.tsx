import type { ReactNode } from 'react';
import { useNow } from '../../lib/clock';
import { sessionClock } from '../../lib/live';
import type { FloorSession } from '../../lib/types';

/** The only thing on a busy page that redraws every second: a session's running clock. */
export function LiveTime({ session, children }: { session: FloorSession; children: (live: ReturnType<typeof sessionClock>) => ReactNode }) {
  const now = useNow();
  return <>{children(sessionClock(session, now))}</>;
}

import type { AppContext } from './context';
import { branches } from './db/schema';
import { sweepCharged } from './services/controllers';
import { autoRollover } from './services/days';
import { sweepNoShows } from './services/reservations';

/**
 * Background duties that must happen even when nobody is clicking:
 * - end-of-day at the cutoff (report generated, next day opened);
 * - reservations that never showed up become no-shows and free their station;
 * Runs on the shop's local server, so it works with no internet.
 */
export async function tick(ctx: AppContext, log: (msg: string, err?: unknown) => void = () => {}) {
  const all = await ctx.db.select({ id: branches.id }).from(branches);
  for (const b of all) {
    try {
      if (await autoRollover(ctx, b.id)) log(`day rolled over for branch ${b.id}`);
      const n = await sweepNoShows(ctx, b.id);
      if (n) log(`${n} reservation(s) marked no-show`);
      await sweepCharged(ctx, b.id);
    } catch (err) {
      log(`scheduler failed for branch ${b.id}`, err);
    }
  }
}

export function startScheduler(ctx: AppContext, log: (msg: string, err?: unknown) => void) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tick(ctx, log);
    } finally {
      running = false;
    }
  }, ctx.config.schedulerIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

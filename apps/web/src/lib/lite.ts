import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeStorage } from '../i18n';

/**
 * Fast mode for old devices: no animations. Turned on by itself on a weak
 * device (few cores, little memory, or a screen that cannot keep up); the user menu overrides it.
 */
interface LiteState {
  /** The user's own choice; null = decide by the device. */
  choice: boolean | null;
  /** This device was seen dropping frames. */
  slow: boolean;
  setChoice: (on: boolean) => void;
}

export const useLite = create<LiteState>()(
  persist((set) => ({ choice: null, slow: false, setChoice: (choice) => set({ choice }) }), {
    name: 'lounge-lite',
    storage: safeStorage,
    partialize: (s) => ({ choice: s.choice, slow: s.slow }) as LiteState,
  }),
);

const weakHardware = () => {
  const n = navigator as Navigator & { deviceMemory?: number };
  return (n.hardwareConcurrency ?? 8) <= 4 || (n.deviceMemory ?? 8) <= 4;
};

export const isLite = (s: Pick<LiteState, 'choice' | 'slow'>) => s.choice ?? (s.slow || weakHardware());

const apply = () => document.documentElement.toggleAttribute('data-lite', isLite(useLite.getState()));

/** Frames per second below which the screen is considered too heavy for the device. */
const SLOW_FPS = 40;

function watchFrames() {
  if (isLite(useLite.getState())) return;
  let frames = 0;
  let from = 0;
  const step = (at: number) => {
    // A hidden tab gets no frames: that says nothing about the device.
    if (document.hidden) return;
    from ||= at;
    frames++;
    if (at - from < 3000) requestAnimationFrame(step);
    else if ((frames * 1000) / (at - from) < SLOW_FPS) useLite.setState({ slow: true });
  };
  requestAnimationFrame(step);
}

export function installLite() {
  apply();
  useLite.subscribe(apply);
  // Judge the quiet screen, not the loading of the app.
  setTimeout(watchFrames, 8000);
}

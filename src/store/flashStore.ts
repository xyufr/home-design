import { create } from 'zustand';

/** how long a flash lasts: three blinks */
export const FLASH_MS = 1800;

/**
 * A short blinking highlight on one item in the 2D plan and the 3D view, so
 * an item picked from the list is easy to spot. `seq` restarts it when the
 * same item is picked again.
 */
interface FlashState {
  kind: 'furniture' | 'opening' | null;
  id: string | null;
  seq: number;
  flash: (kind: 'furniture' | 'opening', id: string) => void;
}

let timer: ReturnType<typeof setTimeout> | undefined;

export const useFlash = create<FlashState>((set, get) => ({
  kind: null,
  id: null,
  seq: 0,
  flash: (kind, id) => {
    clearTimeout(timer);
    set({ kind, id, seq: get().seq + 1 });
    timer = setTimeout(() => set({ kind: null, id: null }), FLASH_MS);
  },
}));

/** brightness 0..1 at `t` ms into a flash: three soft pulses */
export function flashLevel(t: number): number {
  if (t < 0 || t >= FLASH_MS) return 0;
  return Math.sin((t / FLASH_MS) * 3 * Math.PI) ** 2;
}

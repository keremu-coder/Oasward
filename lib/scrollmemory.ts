/**
 * Remembers how far each tab of the owner desk was scrolled, so switching tabs never paints one tab at another tab's offset
 * and returning to a tab puts the owner back where they were. Pure: the caller reads and writes the real scroll position.
 */
export type ScrollMemory = {
  /** Record where the tab being left was scrolled. */
  leave(view: string, y: number): void;
  /** Where the tab being opened should start: its remembered place, or the top on a first visit. Never negative. */
  enter(view: string, maxY: number): number;
  /** Forget a tab, for example after its content was replaced. */
  forget(view: string): void;
};

export function scrollMemory(): ScrollMemory {
  const seen = new Map<string, number>();
  return {
    leave(view, y) {
      seen.set(view, Number.isFinite(y) && y > 0 ? Math.round(y) : 0);
    },
    enter(view, maxY) {
      const y = seen.get(view) ?? 0;
      const limit = Number.isFinite(maxY) && maxY > 0 ? maxY : 0;
      return Math.min(Math.max(0, y), limit);
    },
    forget(view) {
      seen.delete(view);
    },
  };
}

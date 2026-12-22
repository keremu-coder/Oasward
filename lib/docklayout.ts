/**
 * The space the owner's bottom bar takes from the foot of the screen, so the last line of every tab can scroll fully above it.
 * Measured from the bar itself (its real top edge), so larger system text, a badge or the iPhone home-indicator inset are all included.
 * On wide screens the bar becomes a side rail and takes no space at the foot.
 */
export const DOCK_BREATHING = 16;

export function dockSpace(input: { viewportHeight: number; dockTop: number; rail: boolean }): number {
  if (input.rail) return 0;
  const { viewportHeight, dockTop } = input;
  if (!Number.isFinite(viewportHeight) || !Number.isFinite(dockTop) || viewportHeight <= 0) return 0;
  const covered = viewportHeight - dockTop;
  if (covered <= 0) return 0;
  return Math.ceil(covered + DOCK_BREATHING);
}

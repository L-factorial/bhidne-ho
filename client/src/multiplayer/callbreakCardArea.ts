/** Deliberate upward intent, kept separate from ordinary hand rearrangement. */
export function isCallBreakThrow(dx: number, dy: number, vy: number): boolean {
  return dy <= -90 && -dy >= Math.abs(dx) * 1.35 && (dy <= -150 || vy <= -0.65);
}

export function callBreakCardArea(width: number, height: number, count: number) {
  const stageHeight = Math.max(120, Math.min(238, height * .24 + Math.max(0, height - 660) * .21));
  const spread = Math.min(110, Math.max(0, count - 1) * 10);
  const half = spread * Math.PI / 360;
  // Rotated outer corners plus a small horizontal shift at the base of each card.
  const baseOffset = Math.min(18, Math.max(0, count - 1) * 1.5);
  const halfWidth = 142 * Math.sin(half) + 30 * Math.cos(half);
  const scale = Math.min(1.2, (width / 2 - baseOffset - 5) / halfWidth, (stageHeight - 24) / 172);
  const arcTop = Math.max(14, (stageHeight - scale * (142 + 30 * Math.sin(half))) / 2);
  const columns = Math.max(4, Math.min(7, Math.floor(width / 44)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const gridHeight = Math.min(76, (stageHeight - 12 - (rows - 1) * 5) / rows);
  return {stageHeight, spread, baseOffset, arcTop, cardWidth:60 * scale, cardHeight:142 * scale,
    gridHeight, gridWidth:Math.min((width - (columns - 1) * 5) / columns, gridHeight * .72), columns};
}

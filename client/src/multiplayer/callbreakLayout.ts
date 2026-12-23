const cardWidth = 40, cardHeight = 56, labelHeight = 24, gap = 4;
const playHeight = cardHeight + labelHeight;

export function callBreakSeatGeometry(count: number, width: number, fontScale = 1, measuredSeatHeight = 0, availableHeight = 0, compact = false) {
  // Leave space for both side plays, including on narrow phones.
  const seatWidth = Math.min(100, width / 2 - cardWidth - 2 * gap);
  const seatHeight = Math.max(Math.ceil(96 * Math.max(1, fontScale)), Math.ceil(measuredSeatHeight));
  // Top and bottom seats put the score beside the avatar at normal text sizes.
  const endHeight = fontScale > 1 ? seatHeight : seatHeight - (compact ? 40 : 24);
  const minimumHeight = Math.max(seatHeight * 4 + 128, seatHeight * 3 + 240) + 28;
  const height = Math.max(minimumHeight, availableHeight);
  const middle = width / 2;
  const sideY = height * .55;
  const splitTop = count === 3 || count === 5;
  const topInset = splitTop ? 26 : 14;
  const top = (x: number) => ({ x, y: topInset + endHeight / 2, height: endHeight });
  const positions = [{ x: middle, y: height - endHeight / 2 - 14, height: endHeight }];
  if (count >= 4) positions.push({ x: seatWidth / 2, y: sideY, height: seatHeight });
  if (splitTop) positions.push(top(width * .31), top(width * .69));
  else if (count > 1) positions.push(top(middle));
  if (count >= 4) positions.push({ x: width - seatWidth / 2, y: sideY, height: seatHeight });

  // Center the counters in the free strip between the top and side plays.
  const topPlayEnd = topInset + endHeight + gap + playHeight;
  const sidePlayStart = sideY - playHeight / 2;
  const centerY = count < 4 ? height / 2 : (topPlayEnd + sidePlayStart) / 2;
  return { height, seatWidth, seatHeight, center: { x: middle, y: centerY }, positions };
}

export function inwardTrickPosition(layout: { positions: { x: number; y: number; height?: number }[]; seatHeight: number; seatWidth: number; center: { x: number; y: number } }, index: number) {
  const seat = layout.positions[index];
  if (!seat) return layout.center;
  const count = layout.positions.length;
  const side = count >= 4 && (index === 1 || index === count - 1);
  if (side) {
    const direction = seat.x < layout.center.x ? 1 : -1;
    return { x: seat.x + direction * (layout.seatWidth / 2 + gap + cardWidth / 2), y: seat.y - labelHeight / 2 };
  }
  const distance = (seat.height ?? layout.seatHeight) / 2 + gap + cardHeight / 2;
  return { x: seat.x, y: index === 0 ? seat.y - distance - labelHeight : seat.y + distance };
}

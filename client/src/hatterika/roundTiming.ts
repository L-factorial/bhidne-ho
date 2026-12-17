import type { Reveal } from './table';

export function cancelledBids(reveal?: Reveal) {
  const bids = Object.values(reveal?.bids ?? {});
  return new Set(bids.filter((v, i) => bids.indexOf(v) !== i));
}

export const calloutStart = 2350;
const normal = { callout: false, flip: 450, cancel: 1350, decide: calloutStart, fly: 2950, land: 3850, end: 5200 };
const extra = 2000;
const clash = {
  ...normal,
  callout: true,
  decide: normal.decide + extra,
  fly: normal.fly + extra,
  land: normal.land + extra,
  end: normal.end + extra,
};

// Use the combined score after carry. A zero total has no leading bid.
export function roundTiming(reveal?: Reveal) {
  const cancelled = cancelledBids(reveal);
  if (!reveal || !cancelled.size) return normal;
  const bids = Object.values(reveal.bids);
  if (bids.every((bid) => cancelled.has(bid))) return clash;
  if (reveal.value === 0) return normal;
  const leadingBid = reveal.value > 0 ? Math.max(...bids) : Math.min(...bids);
  return cancelled.has(leadingBid) ? clash : normal;
}

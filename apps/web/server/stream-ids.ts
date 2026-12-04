// Valkey stream IDs, "<milliseconds>-<sequence>", which only grow within one stream.

const parseStreamId = (id: string): [bigint, bigint] => {
  const [ms = 0n, sequence = 0n] = id.split("-").map(BigInt);
  return [ms, sequence];
};

// Negative if a was written before b, positive if after, 0 if they're the same.
export function compareIdsWithinStream(a: string, b: string): number {
  const [aMs, aSequence] = parseStreamId(a);
  const [bMs, bSequence] = parseStreamId(b);
  if (aMs !== bMs) return aMs < bMs ? -1 : 1;
  if (aSequence !== bSequence) return aSequence < bSequence ? -1 : 1;
  return 0;
}

// Like compareIdsWithinStream, for IDs of different streams. Each stream counts its own
// sequence, so within one millisecond the order is unknown: that's a tie (0).
export function compareIdsByMilliseconds(a: string, b: string): number {
  const [aMs] = parseStreamId(a);
  const [bMs] = parseStreamId(b);
  return aMs < bMs ? -1 : aMs > bMs ? 1 : 0;
}

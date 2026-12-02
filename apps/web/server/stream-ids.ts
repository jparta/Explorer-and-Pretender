// Valkey stream IDs, "<milliseconds>-<sequence>", which only grow within one stream.

// Negative if a was written before b, positive if after, 0 if they're the same.
export function compareIdsWithinStream(a: string, b: string): number {
  const [aMs = 0n, aSequence = 0n] = a.split("-").map(BigInt);
  const [bMs = 0n, bSequence = 0n] = b.split("-").map(BigInt);
  if (aMs !== bMs) return aMs < bMs ? -1 : 1;
  if (aSequence !== bSequence) return aSequence < bSequence ? -1 : 1;
  return 0;
}

// Like compareIdsWithinStream, for IDs of different streams. Each stream counts its own
// sequence, so within one millisecond the order is unknown: that's a tie (0).
export function compareIdsByMilliseconds(a: string, b: string): number {
  const aMs = BigInt(a.split("-")[0] ?? 0);
  const bMs = BigInt(b.split("-")[0] ?? 0);
  return aMs < bMs ? -1 : aMs > bMs ? 1 : 0;
}

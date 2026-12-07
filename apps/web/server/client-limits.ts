// What one client address may do (D81): so many requests in any stretch of a window's
// length, and so many event connections open at once. Counted in memory, so each web pod
// counts on its own. An IPv6 visitor usually holds a whole /64 block and can switch
// between its addresses, so IPv6 addresses count per /64 block.
export type ClientAddressLimits = { openConnectionsPerAddress: number; requestsPerWindow: number; requestWindowSeconds: number };

export class ClientLimits {
  // When each address's accepted requests of the last window were made.
  private readonly requestTimesMsByAddress = new Map<string, number[]>();
  private forgotIdleAddressesAtMs: number;
  private readonly openByAddress = new Map<string, number>();

  constructor(
    private readonly limits: ClientAddressLimits,
    private readonly nowMs: () => number,
  ) {
    this.forgotIdleAddressesAtMs = nowMs();
  }

  // Says whether the request is within the limit, and counts it if so: a sliding window,
  // so a refused request uses up nothing.
  countRequestIfWithinLimit(clientAddress: string): boolean {
    const addressBlock = addressBlockOf(clientAddress);
    const nowMs = this.nowMs();
    const windowStartMs = nowMs - this.limits.requestWindowSeconds * 1000;
    this.forgetIdleAddresses(windowStartMs);
    const recentTimesMs = (this.requestTimesMsByAddress.get(addressBlock) ?? []).filter((timeMs) => timeMs > windowStartMs);
    const isWithinLimit = recentTimesMs.length < this.limits.requestsPerWindow;
    if (isWithinLimit) recentTimesMs.push(nowMs);
    this.requestTimesMsByAddress.set(addressBlock, recentTimesMs);
    return isWithinLimit;
  }

  // Once per window, so that addresses that stopped asking don't pile up in memory.
  private forgetIdleAddresses(windowStartMs: number): void {
    if (this.forgotIdleAddressesAtMs > windowStartMs) return;
    this.forgotIdleAddressesAtMs = this.nowMs();
    for (const [addressBlock, timesMs] of this.requestTimesMsByAddress) {
      if ((timesMs.at(-1) ?? 0) <= windowStartMs) this.requestTimesMsByAddress.delete(addressBlock);
    }
  }

  // Counts a new open connection and returns the call that releases it, or nothing if
  // the address already has as many as it may.
  countConnectionIfWithinLimit(clientAddress: string): (() => void) | undefined {
    const addressBlock = addressBlockOf(clientAddress);
    const open = this.openByAddress.get(addressBlock) ?? 0;
    if (open >= this.limits.openConnectionsPerAddress) return undefined;
    this.openByAddress.set(addressBlock, open + 1);
    return () => {
      const remainingOpenCount = (this.openByAddress.get(addressBlock) ?? 1) - 1;
      if (remainingOpenCount === 0) this.openByAddress.delete(addressBlock);
      else this.openByAddress.set(addressBlock, remainingOpenCount);
    };
  }
}

// What the limits count as one client: an IPv6 address's /64 block, written as its first
// four groups, or any other address as it is.
export function addressBlockOf(address: string): string {
  if (!address.includes(":") || address.startsWith("::ffff:")) return address;
  const [head = "", tail] = address.split("::");
  const headGroups = head === "" ? [] : head.split(":");
  const tailGroups = tail === undefined || tail === "" ? [] : tail.split(":");
  const missingGroups = tail === undefined ? [] : Array(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill("0");
  const groups = [...headGroups, ...missingGroups, ...tailGroups];
  return `${groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":")}::/64`;
}

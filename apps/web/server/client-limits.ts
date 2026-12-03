// What one client address may do (D81): so many requests per window, and so many event
// connections open at once. Counted in memory, so each web pod counts on its own.
export type ClientAddressLimits = { openConnectionsPerAddress: number; requestsPerWindow: number; requestWindowMs: number };

export class ClientLimits {
  private requestsByAddress = new Map<string, number>();
  private requestWindowStartedAtMs: number;
  private readonly openByAddress = new Map<string, number>();

  constructor(
    private readonly limits: ClientAddressLimits,
    private readonly nowMs: () => number,
  ) {
    this.requestWindowStartedAtMs = nowMs();
  }

  // Counts the request, and says whether it's within the limit. The windows are the same
  // for every address, and the counts are dropped with each window.
  countRequestAndCheckLimit(address: string): boolean {
    if (this.nowMs() - this.requestWindowStartedAtMs >= this.limits.requestWindowMs) {
      this.requestsByAddress = new Map();
      this.requestWindowStartedAtMs = this.nowMs();
    }
    const requests = (this.requestsByAddress.get(address) ?? 0) + 1;
    this.requestsByAddress.set(address, requests);
    return requests <= this.limits.requestsPerWindow;
  }

  // Counts a new open connection and returns the call that releases it, or nothing if
  // the address already has as many as it may.
  countConnectionIfWithinLimit(address: string): (() => void) | undefined {
    const open = this.openByAddress.get(address) ?? 0;
    if (open >= this.limits.openConnectionsPerAddress) return undefined;
    this.openByAddress.set(address, open + 1);
    return () => {
      const remainingOpenCount = (this.openByAddress.get(address) ?? 1) - 1;
      if (remainingOpenCount === 0) this.openByAddress.delete(address);
      else this.openByAddress.set(address, remainingOpenCount);
    };
  }
}

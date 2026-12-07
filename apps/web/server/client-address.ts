// The visitor's own address, for the per-address limits (D81). Behind Traefik every request
// comes from Traefik's pod, so a request from the trusted proxy range counts as the last
// address in X-Forwarded-For: the one Traefik added, which a visitor can't choose (D110).
// From anywhere else the header is ignored. IPv4 ranges only: the cluster's pods are IPv4.

export function visitorAddressOf(request: { peerAddress: string | undefined; forwardedFor: string | undefined; trustedProxyCidr: string }): string {
  const { peerAddress, forwardedFor, trustedProxyCidr } = request;
  if (peerAddress === undefined) return "unknown";
  if (!isInIpv4Range(withoutIpv4MappedPrefix(peerAddress), trustedProxyCidr)) return peerAddress;
  const addedByProxy = forwardedFor
    ?.split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .at(-1);
  return addedByProxy ?? peerAddress;
}

// An IPv4 address as a dual-stack socket reports it, such as ::ffff:10.42.0.7.
function withoutIpv4MappedPrefix(address: string): string {
  return address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
}

// Whether text is an IPv4 range such as 10.42.0.0/16, with every number in bounds.
export function isIpv4Range(cidr: string): boolean {
  const [rangeStart, prefixLengthText, ...rest] = cidr.split("/");
  return rest.length === 0 && ipv4ToNumber(rangeStart ?? "") !== undefined && /^(\d|[12]\d|3[0-2])$/.test(prefixLengthText ?? "");
}

function isInIpv4Range(address: string, cidr: string): boolean {
  const [rangeStart, prefixLengthText] = cidr.split("/");
  const addressNumber = ipv4ToNumber(address);
  const rangeStartNumber = ipv4ToNumber(rangeStart ?? "");
  const prefixLength = Number(prefixLengthText);
  if (addressNumber === undefined || rangeStartNumber === undefined) return false;
  const mask = prefixLength === 0 ? 0 : (~0 << (32 - prefixLength)) >>> 0;
  return (addressNumber & mask) >>> 0 === (rangeStartNumber & mask) >>> 0;
}

function ipv4ToNumber(address: string): number | undefined {
  const parts = address.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return undefined;
  return parts.reduce((total, part) => total * 256 + Number(part), 0);
}

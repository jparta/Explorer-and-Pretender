// Which address the per-address limits count (D81, D110): the visitor's own, even behind Traefik.
import { describe, expect, test } from "bun:test";
import { visitorAddressOf } from "./client-address.ts";

const POD_RANGE = "10.42.0.0/16"; // k3s's default pod range

describe("visitorAddressOf", () => {
  test("a request from the trusted proxy counts as the last address in X-Forwarded-For, the one Traefik added", () => {
    expect(visitorAddressOf({ peerAddress: "10.42.0.7", forwardedFor: "1.2.3.4, 203.0.113.9", trustedProxyCidr: POD_RANGE })).toBe("203.0.113.9");
  });

  test("an IPv4 peer written as IPv6 still counts as within the range", () => {
    expect(visitorAddressOf({ peerAddress: "::ffff:10.42.3.1", forwardedFor: "203.0.113.9", trustedProxyCidr: POD_RANGE })).toBe("203.0.113.9");
  });

  test("from anywhere else, the header is ignored: a visitor can't pick their own address", () => {
    expect(visitorAddressOf({ peerAddress: "198.51.100.5", forwardedFor: "203.0.113.9", trustedProxyCidr: POD_RANGE })).toBe("198.51.100.5");
    expect(visitorAddressOf({ peerAddress: "10.43.0.1", forwardedFor: "203.0.113.9", trustedProxyCidr: POD_RANGE })).toBe("10.43.0.1");
  });

  test("from the trusted proxy without the header, the proxy's own address counts", () => {
    expect(visitorAddressOf({ peerAddress: "10.42.0.7", forwardedFor: undefined, trustedProxyCidr: POD_RANGE })).toBe("10.42.0.7");
    expect(visitorAddressOf({ peerAddress: "10.42.0.7", forwardedFor: " , ", trustedProxyCidr: POD_RANGE })).toBe("10.42.0.7");
  });

  test("an unknown peer counts as one address, unknown", () => {
    expect(visitorAddressOf({ peerAddress: undefined, forwardedFor: "203.0.113.9", trustedProxyCidr: POD_RANGE })).toBe("unknown");
  });
});

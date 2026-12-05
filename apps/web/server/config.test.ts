// The web server's settings: values from the environment, and refusing what's missing.
import { expect, test } from "bun:test";
import { loadWebConfig } from "./config.ts";

const env = {
  PRESENCE_EXPIRE_SECONDS: "30",
  REVEAL_RATE_EXPLORER_CHARS_PER_SECOND: "30",
  REVEAL_RATE_PRETENDER_CHARS_PER_SECOND: "120",
  VALKEY_HOST: "valkey",
  VALKEY_PORT: "6379",
  PORT: "3000",
  CLIENT_MAX_OPEN_CONNECTIONS: "20",
  CLIENT_MAX_REQUESTS_PER_WINDOW: "100",
  CLIENT_REQUEST_WINDOW_SECONDS: "10",
  TRUSTED_PROXY_CIDR: "10.42.0.0/16",
};

test("takes each value from its variable, its own and the shared ones", () => {
  expect(loadWebConfig(env)).toMatchObject({
    valkeyHost: "valkey",
    valkeyPort: 6379,
    port: 3000,
    presenceExpireSeconds: 30,
    sharedSettings: { revealRateCharsPerSecond: { explorer: 30, pretender: 120 } },
    clientAddressLimits: { openConnectionsPerAddress: 20, requestsPerWindow: 100, requestWindowSeconds: 10 },
    trustedProxyCidr: "10.42.0.0/16",
  });
});

test("refuses to start with settings missing, naming each: the values live only in the ConfigMaps", () => {
  const load = () => loadWebConfig({});
  for (const name of ["VALKEY_HOST", "VALKEY_PORT", "PORT", "CLIENT_MAX_OPEN_CONNECTIONS", "PRESENCE_EXPIRE_SECONDS", "TRUSTED_PROXY_CIDR", "REVEAL_RATE_EXPLORER_CHARS_PER_SECOND"]) {
    expect(load).toThrow(new RegExp(name));
  }
});

test("refuses a trusted proxy range that isn't an IPv4 range (D110)", () => {
  for (const trustedProxyCidr of ["10.42.0.0", "10.42.0.0/33", "300.42.0.0/16", "fd00::/8", "anything"]) {
    expect(() => loadWebConfig({ ...env, TRUSTED_PROXY_CIDR: trustedProxyCidr })).toThrow(/TRUSTED_PROXY_CIDR/);
  }
});

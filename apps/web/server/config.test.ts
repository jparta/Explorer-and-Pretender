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
};

test("takes each value from its variable, its own and the shared ones", () => {
  expect(loadWebConfig(env)).toMatchObject({
    valkeyHost: "valkey",
    valkeyPort: 6379,
    port: 3000,
    sharedSettings: { presenceExpireSeconds: 30 },
  });
});

test("refuses to start with settings missing, naming each: the values live only in the ConfigMaps", () => {
  const load = () => loadWebConfig({ PRESENCE_EXPIRE_SECONDS: "30" });
  for (const name of ["VALKEY_HOST", "VALKEY_PORT", "PORT", "REVEAL_RATE_EXPLORER_CHARS_PER_SECOND"]) {
    expect(load).toThrow(new RegExp(name));
  }
});

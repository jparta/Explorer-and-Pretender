import { expect, test } from "bun:test";
import { parseEnvironment, SharedEnvironment, toSettings } from "./settings.ts";

const loadSharedSettings = (env: Record<string, string | undefined>) => toSettings(parseEnvironment(SharedEnvironment, env));

const sharedEnv = {
  REVEAL_RATE_EXPLORER_CHARS_PER_SECOND: "20",
  REVEAL_RATE_PRETENDER_CHARS_PER_SECOND: "200",
};

test("refuses to start with settings missing, naming each: the values live only in the ConfigMap", () => {
  const load = () => loadSharedSettings({ REVEAL_RATE_EXPLORER_CHARS_PER_SECOND: "20" });
  expect(load).toThrow(/REVEAL_RATE_PRETENDER_CHARS_PER_SECOND/);
});

test("takes each value from its environment variable", () => {
  const settings = loadSharedSettings(sharedEnv);
  expect(settings).toEqual({
    revealRateCharsPerSecond: { explorer: 20, pretender: 200 },
  });
});

test("ignores unrelated variables", () => {
  expect(() => loadSharedSettings({ ...sharedEnv, PATH: "/usr/bin", HOME: "/root" })).not.toThrow();
});

test.each(["0", "-1", "2.5", "abc", ""])("refuses %p", (value) => {
  expect(() => loadSharedSettings({ ...sharedEnv, REVEAL_RATE_EXPLORER_CHARS_PER_SECOND: value })).toThrow(/REVEAL_RATE_EXPLORER_CHARS_PER_SECOND/);
});

test("one error names every invalid variable", () => {
  const load = () =>
    loadSharedSettings({ REVEAL_RATE_EXPLORER_CHARS_PER_SECOND: "2.5", REVEAL_RATE_PRETENDER_CHARS_PER_SECOND: "0" });
  expect(load).toThrow(/REVEAL_RATE_EXPLORER_CHARS_PER_SECOND/);
  expect(load).toThrow(/REVEAL_RATE_PRETENDER_CHARS_PER_SECOND/);
});

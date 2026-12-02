// The test page's template: its heartbeat interval is filled in when the server starts.
import { describe, expect, test } from "bun:test";
import { fillInTestPage } from "./test-page.ts";

describe("fillInTestPage", () => {
  test("puts the heartbeat interval in every place the template has the placeholder", () => {
    const html = fillInTestPage("a=__HEARTBEAT_INTERVAL_MS__; b=__HEARTBEAT_INTERVAL_MS__", 5000);
    expect(html).toBe("a=5000; b=5000");
  });

  test("fails loudly when the template has no placeholder, instead of serving a page that can't work", () => {
    expect(() => fillInTestPage("<p>no placeholder</p>", 5000)).toThrow(/HEARTBEAT_INTERVAL_MS/);
  });

  test("leaves no placeholder in the real test page", async () => {
    const template = await Bun.file(new URL("../test-page/index.html", import.meta.url)).text();
    expect(fillInTestPage(template, 5000)).not.toContain("__HEARTBEAT_INTERVAL_MS__");
  });
});

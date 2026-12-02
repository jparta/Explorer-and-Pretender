// The test page is a template: its heartbeat interval comes from the shared constant,
// so it's filled in here, when the server starts.
const PLACEHOLDER = "__HEARTBEAT_INTERVAL_MS__";

// Throws if the template has no placeholder, so a misspelled one fails at start-up
// and not in the browser.
export function fillInTestPage(template: string, heartbeatIntervalMs: number): string {
  if (!template.includes(PLACEHOLDER)) throw new Error(`the test page has no ${PLACEHOLDER} to fill in`);
  return template.replaceAll(PLACEHOLDER, String(heartbeatIntervalMs));
}

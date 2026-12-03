// The web server's start-up and shutdown: loads its settings and its Valkey password,
// opens its two Valkey connections (section 2.1), serves the endpoints, starts the reader
// loop, and on SIGTERM shuts down as in section 2.6 (D74). app.test.ts covers the
// rest; running it in the cluster checks this file.
import { connectValkey, errorFields, HEARTBEAT_INTERVAL_SECONDS, makeLogger } from "@exhibition/shared";
import { getConnInfo } from "hono/bun";
import { createApp } from "./app.ts";
import { loadWebConfig } from "./config.ts";
import { ReaderLoop } from "./reader.ts";
import { fillInTestPage } from "./test-page.ts";

const VALKEY_PASSWORD_FILE = "/etc/valkey-password/web"; // mounted from its Secret (D37)
const TEST_PAGE_FILE = new URL("../test-page/index.html", import.meta.url);
const SHUTDOWN_WAIT_MS = 5_000; // D74: long enough for every node's routing to drop the pod
const READ_BLOCK_MS = 5_000; // how long one blocking read waits before the reader loop reads again
const FIRST_READ_RETRY_PAUSE_MS = 1_000; // the first pause after a read error other than a dropped connection
const MAX_READ_RETRY_PAUSE_MS = 16_000; // the pause doubles with each failed read in a row, up to this
// What one client address may do (D81).
const CLIENT_ADDRESS_LIMITS = { openConnectionsPerAddress: 20, requestsPerWindow: 100, requestWindowMs: 10_000 };
// A quiet SSE connection gets a comment line this often. Bun closes a connection that has
// sent nothing for its idle timeout, 10 s by default.
const KEEP_ALIVE_MS = 5_000;

const log = makeLogger("web");

startWebServer().catch((error) => {
  log.error("start-up failed", errorFields(error));
  process.exit(1);
});

async function startWebServer() {
  const config = loadWebConfig();
  const passwordFile = Bun.file(VALKEY_PASSWORD_FILE);
  if (!(await passwordFile.exists())) throw new Error(`Secret file missing: ${VALKEY_PASSWORD_FILE}`);
  const valkeyPassword = (await passwordFile.text()).trim();
  const valkeyUrl = `valkey://web:${encodeURIComponent(valkeyPassword)}@${config.valkeyHost}:${config.valkeyPort}`;
  const readerClient = connectValkey(valkeyUrl);
  const commandsClient = connectValkey(valkeyUrl);

  const reader = new ReaderLoop({ client: readerClient, log, blockMs: READ_BLOCK_MS, firstRetryPauseMs: FIRST_READ_RETRY_PAUSE_MS, maxRetryPauseMs: MAX_READ_RETRY_PAUSE_MS });
  const web = createApp({
    commandsClient,
    reader,
    presenceExpireSeconds: config.sharedSettings.presenceExpireSeconds,
    keepAliveMs: KEEP_ALIVE_MS,
    testPageHtml: fillInTestPage(await Bun.file(TEST_PAGE_FILE).text(), HEARTBEAT_INTERVAL_SECONDS * 1000),
    log,
    limits: CLIENT_ADDRESS_LIMITS,
    clientAddressOf: (c) => getConnInfo(c).remote.address ?? "unknown",
    nowMs: Date.now,
  });
  const server = Bun.serve({ port: config.port, fetch: web.app.fetch });
  log.info("web server started", { port: server.port });
  // The reader loop starts after the server is listening, because its start waits for Valkey
  // if it's away: a pod that isn't listening fails /livez and gets restarted, while one
  // that listens stays up and answers /readyz with 503 until the loop has started (section 4).
  reader.start().then(
    () => {
      if (reader.hasStarted()) log.info("reader loop started");
    },
    (error) => {
      log.error("start-up failed", errorFields(error));
      process.exit(1);
    },
  );

  let isStopping = false;
  const shutdown = async () => {
    if (isStopping) return;
    isStopping = true;
    try {
      log.info("shutting down: waiting for the routing to drop this pod");
      await Bun.sleep(SHUTDOWN_WAIT_MS);
      web.closeAllConnections();
      await reader.stop();
      await server.stop();
      commandsClient.close();
      log.info("shut down");
      process.exit(0);
    } catch (error) {
      log.error("shutdown failed", errorFields(error));
      process.exit(1);
    }
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

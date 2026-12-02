// The web server's start-up and shutdown: loads its settings and its Valkey password,
// opens its two Valkey connections (section 2.1), serves the endpoints, starts the reader
// loop, and on SIGTERM shuts down as in section 2.5 (D74). app.test.ts covers the
// rest; running it in the cluster checks this file.
import { connectValkey, errorFields, HEARTBEAT_INTERVAL_SECONDS, makeLogger } from "@exhibition/shared";
import { createApp } from "./app.ts";
import { loadWebConfig } from "./config.ts";
import { ReaderLoop } from "./reader.ts";

const VALKEY_PASSWORD_FILE = "/etc/valkey-password/web"; // mounted from its Secret (D37)
const TEST_PAGE_FILE = new URL("../test-page/index.html", import.meta.url);
const SHUTDOWN_WAIT_MS = 5_000; // D74: long enough for every node's routing to drop the pod
const READ_BLOCK_MS = 5_000; // how long one blocking read waits before the reader loop reads again
const READ_RETRY_PAUSE_MS = 1_000; // the pause after a read error other than a dropped connection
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

  const reader = new ReaderLoop({ client: readerClient, log, blockMs: READ_BLOCK_MS, retryPauseMs: READ_RETRY_PAUSE_MS });
  const web = createApp({
    commandsClient,
    reader,
    presenceExpireSeconds: config.sharedSettings.presenceExpireSeconds,
    keepAliveMs: KEEP_ALIVE_MS,
    // The page's heartbeat interval comes from the shared constant, filled in here.
    testPageHtml: (await Bun.file(TEST_PAGE_FILE).text()).replace(
      "__HEARTBEAT_INTERVAL_MS__",
      String(HEARTBEAT_INTERVAL_SECONDS * 1000),
    ),
    log,
  });
  const server = Bun.serve({ port: config.port, fetch: web.app.fetch });
  log.info("web server started", { port: server.port });
  // The reader loop starts after the server is listening, because its start waits for Valkey
  // if it's away: a pod that isn't listening fails /livez and gets restarted, while one
  // that listens stays up and answers /readyz with 503 until the loop has started (section 4).
  reader.start().then(
    () => log.info("reader loop started"),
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
      readerClient.close();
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

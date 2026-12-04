// The runner's start-up and shutdown: loads its settings and Secrets, waits for Valkey,
// picks up what a previous runner left, runs a loop per slot, and ends running Sessions
// cleanly on SIGTERM. runner.test.ts runs everything else end to end.
import { loadWordLists } from "./codephrase.ts";
import { loadRunnerConfig } from "./config.ts";
import { isAlive, startHealthServer } from "./health.ts";
import { createModelClient, MODEL_CALL_TIMEOUT_MS } from "./llm.ts";
import { describeError, errorFields, readSecretFile } from "@exhibition/shared";
import { log } from "./log.ts";
import { makeRunSession, loadPrompts } from "./runner.ts";
import { SlotLoops } from "./slots.ts";
import { waitUntilValkeyAnswers } from "./startup.ts";
import { connectValkey, ValkeyStore } from "./store.ts";

// Where the Secrets are mounted (D37), and the constants of the loop.
const LLM_API_KEY_FILE = "/etc/llm-api/LLM_API_KEY";
const VALKEY_PASSWORD_FILE = "/etc/valkey-password/runner";
const HEALTH_PORT = 8080; // the liveness probe's port, named in the Deployment
const TICK_INTERVAL_MS = 1_000; // each slot is checked once a second (architecture 6.2)
const MAX_TICK_AGE_MS = 10_000; // a loop that hasn't ticked for this long fails liveness (D29)
const VALKEY_ANSWER_TIMEOUT_MS = 5_000; // how long each start-up check waits for Valkey to answer
const VALKEY_RETRY_PAUSE_MS = 5_000; // the pause before trying again after Valkey refused or failed
const SLOT_STATES_RETRY_PAUSE_MS = 1_000; // the pause before writing the slot states again after a failure

// A start-up error, such as a missing setting or Secret file, is logged as a JSON line
// with its stack, and the process exits so Kubernetes restarts the container.
startRunner().catch((error) => {
  log.error("start-up failed", errorFields(error));
  process.exit(1);
});

async function startRunner() {
  const config = loadRunnerConfig();
  const apiKey = await readSecretFile(LLM_API_KEY_FILE);
  const valkeyPassword = await readSecretFile(VALKEY_PASSWORD_FILE);

  const valkeyClient = connectValkey(
    `valkey://runner:${encodeURIComponent(valkeyPassword)}@${config.valkeyHost}:${config.valkeyPort}`,
  );
  const store = new ValkeyStore(valkeyClient);

  const slotLoops = new SlotLoops({
    store,
    slotCount: config.slotCount,
    endingAndIntermissionSeconds: config.endingAndIntermissionSeconds,
    dailySpendCapDollars: config.dailySpendCapDollars,
    slotStatesRetryPauseMs: SLOT_STATES_RETRY_PAUSE_MS,
    nowMs: Date.now,
    runSession: makeRunSession({
      config,
      modelClient: createModelClient({ baseUrl: config.llmBaseUrl, apiKey, timeoutMs: MODEL_CALL_TIMEOUT_MS }),
      store,
      prompts: await loadPrompts(),
      words: await loadWordLists("terminal"),
    }),
  });

  let loopsStarted = false;
  let stopping = false;
  // Alive while starting up; after that, while every slot loop keeps ticking.
  const healthServer = startHealthServer(
    HEALTH_PORT,
    () => !loopsStarted || isAlive(slotLoops.lastTickAtMs(), Date.now(), MAX_TICK_AGE_MS),
  );

  // Shutdown first waits for the running Sessions to end (D104); the slot loops keep
  // ticking meanwhile, so presence still stops Sessions and liveness still passes.
  // While Valkey is down, the endings and the last slot-state write wait in the offline
  // queue too (and a slot-state write that fails keeps being tried), so shutdown waits
  // until Kubernetes kills the pod at the end of its grace period; the next runner's
  // resumePreviousSlotStates() then ends those Sessions (runner component doc, section 2.1).
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    log.info("shutting down", { waitForSessionsSeconds: config.shutdownWaitForSessionsSeconds });
    await slotLoops.shutdown(config.shutdownWaitForSessionsSeconds);
    valkeyClient.close();
    healthServer.stop(true);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  // Valkey may not be reachable yet, right after the cluster starts. Commands then wait in
  // the client's offline queue rather than fail, so each check waits a few seconds for an
  // answer and logs that it's still waiting. If reading the previous slot states or ending
  // a previous Session fails, for example because Valkey went away again, it waits and
  // starts over. Writing the new slot states doesn't fail: the writer keeps trying.
  for (;;) {
    await waitUntilValkeyAnswers(() => store.ping(), {
      answerTimeoutMs: VALKEY_ANSWER_TIMEOUT_MS,
      retryPauseMs: VALKEY_RETRY_PAUSE_MS,
      log,
    });
    try {
      await slotLoops.resumePreviousSlotStates();
      break;
    } catch (error) {
      log.warn("start-up: picking up the slot states failed, retrying", { error: describeError(error) });
      await Bun.sleep(VALKEY_RETRY_PAUSE_MS);
    }
  }

  log.info("runner started", {
    slots: config.slotCount,
    models: config.model,
  });
  loopsStarted = true;
  for (let slotIndex = 0; slotIndex < config.slotCount; slotIndex++) {
    void (async () => {
      for (;;) {
        await slotLoops.tick(slotIndex);
        await Bun.sleep(TICK_INTERVAL_MS);
      }
    })();
  }
}

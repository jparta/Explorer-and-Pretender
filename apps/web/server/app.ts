// The web server's endpoints (architecture 5): GET /events, GET /settings, POST /presence
// and the health checks. The page itself is served by Bun, not by this app (D88).
// Doesn't open connections or listen itself: the Valkey clients
// and the reader loop are passed in, so the tests can run it against a throwaway Valkey.
import type { RedisClient } from "bun";
import { describeError, errorFields, type Logger, PRESENCE_KEY, type PageSettings, WATCHING_EXPIRE_SECONDS, watchingKey } from "@exhibition/shared";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { ClientLimits, type ClientAddressLimits } from "./client-limits.ts";
import { ConnectionHandler } from "./events.ts";
import type { ReaderLoop } from "./reader.ts";

const READY_TIMEOUT_MS = 1_000; // D76: how long /readyz waits for Valkey's answer

const PresenceRequest = z.object({ focusedSlot: z.number().int().nonnegative() });

export type WebApp = {
  app: Hono;
  // Ends every open SSE connection, as on shutdown (section 2.6).
  closeAllConnections: () => void;
};

export function createApp(options: {
  commandsClient: RedisClient;
  reader: ReaderLoop;
  presenceExpireSeconds: number;
  keepAliveMs: number; // how often a quiet SSE connection gets a comment line, to stay open
  revealRateCharsPerSecond: PageSettings["revealRateCharsPerSecond"];
  log: Logger;
  limits: ClientAddressLimits;
  clientAddressOf: (c: Context) => string;
  nowMs: () => number;
}): WebApp {
  const { commandsClient, reader, log } = options;
  const app = new Hono();
  const closeFunctions = new Set<() => void>();
  // Whether /readyz has had a PING answered. A client that has never sent a command reports
  // itself as not connected, so only a client that has answered before can be known to be down.
  let hasValkeyAnswered = false;

  // A request that fails is logged with its stack, and answered 500.
  app.onError((error, c) => {
    log.error("request failed", { path: c.req.path, ...errorFields(error) });
    return c.text("internal error", 500);
  });

  const clientLimits = new ClientLimits(options.limits, options.nowMs);
  // Every request but the kubelet's health checks counts towards its address's limit (D81).
  app.use(async (c, next) => {
    if (c.req.path === "/livez" || c.req.path === "/readyz") return next();
    if (!clientLimits.countRequestIfWithinLimit(options.clientAddressOf(c))) return c.text("too many requests", 429);
    return next();
  });

  app.get("/settings", (c) => c.json({ revealRateCharsPerSecond: options.revealRateCharsPerSecond } satisfies PageSettings));

  app.get("/events", (c) => {
    // Hono answers HEAD with the GET handler and drops the body, so a stream opened for it
    // would never be closed.
    if (c.req.method === "HEAD") return c.body(null);
    const uncountConnection = clientLimits.countConnectionIfWithinLimit(options.clientAddressOf(c));
    if (!uncountConnection) return c.text("too many open connections", 429);
    return streamSSE(c, async (stream) => {
      const handler = new ConnectionHandler({
        commandsClient,
        reader,
        log,
        send: (message) => stream.writeSSE(message),
      });
      let close = () => {};
      const closed = new Promise<void>((resolve) => {
        close = resolve;
      });
      closeFunctions.add(close);
      stream.onAbort(close);
      const keepAlive = setInterval(() => void stream.write(": keep-alive\n\n"), options.keepAliveMs);
      log.info("SSE connection opened", { open: closeFunctions.size });
      try {
        // A reloaded page names its Sessions in the address, since a new EventSource can't set
        // Last-Event-ID (D92); the browser's own reconnects send the header, which wins.
        await handler.start(c.req.header("Last-Event-ID") ?? c.req.query("cursor"));
        await closed;
      } catch (error) {
        // The browser reconnects, and its catch-up starts over.
        log.error("SSE connection failed", errorFields(error));
      } finally {
        clearInterval(keepAlive);
        handler.stop();
        closeFunctions.delete(close);
        uncountConnection();
        log.info("SSE connection closed", { open: closeFunctions.size });
      }
    });
  });

  app.post("/presence", async (c) => {
    const slotCount = reader.latestSlotStates()?.length;
    if (slotCount === undefined) return c.text("the slot count isn't known yet", 503);
    const request = PresenceRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!request.success) {
      log.warn("presence request refused", { error: z.prettifyError(request.error) });
      return c.text(z.prettifyError(request.error), 400);
    }
    const { focusedSlot } = request.data;
    if (focusedSlot >= slotCount) {
      log.warn("presence request refused", { focusedSlot, slotCount });
      return c.text(`no slot ${focusedSlot}: there are ${slotCount}`, 400);
    }
    await Promise.all([
      commandsClient.set(PRESENCE_KEY, "1", "EX", options.presenceExpireSeconds),
      commandsClient.set(watchingKey(focusedSlot), "1", "EX", WATCHING_EXPIRE_SECONDS),
    ]);
    return c.body(null, 204);
  });

  app.get("/readyz", async (c) => {
    // A pod that started while Valkey was away listens, but has nothing to serve until its
    // reader loop has started (section 4).
    if (!reader.hasStarted()) return c.text("the reader loop hasn't started", 503);
    // A PING sent while the client knows it is disconnected would wait in its offline queue,
    // and the probe, every 2 s, would add one more each time.
    if (hasValkeyAnswered && !commandsClient.connected) return c.text("Valkey's connection is down", 503);
    const answered = await Promise.race([
      commandsClient.ping().then(() => true),
      Bun.sleep(READY_TIMEOUT_MS).then(() => false),
    ]).catch((error) => {
      log.warn("readiness: Valkey refused", { error: describeError(error) });
      return false;
    });
    if (!answered) return c.text("Valkey doesn't answer", 503);
    hasValkeyAnswered = true;
    return c.text("ready");
  });

  app.get("/livez", (c) => c.text("ok"));

  return {
    app,
    closeAllConnections: () => {
      for (const close of closeFunctions) close();
    },
  };
}

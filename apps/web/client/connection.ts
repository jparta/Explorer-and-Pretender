// The /events connection. The browser reconnects a dropped EventSource by itself and
// resumes from its position; after an error answer it gives up, so a new one is opened,
// which gets what a new viewer gets (D86).
import { parseAndValidateJson, SseEvent } from "@exhibition/shared/events";

const EVENT_SOURCE_CLOSED = 2; // EventSource.CLOSED
const FIRST_RETRY_PAUSE_MS = 2_000;
const MAX_RETRY_PAUSE_MS = 32_000;

export type EventSourceLike = {
  readyState: number;
  onopen: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((message: { data: string }) => void) | null;
  close: () => void;
};

// Returns a function that closes the connection for good.
export function connectToEvents(options: {
  openEventSource: () => EventSourceLike;
  onEvent: (event: SseEvent) => void;
  onStartOver: () => void; // what the page shows no longer continues; drop it
  onConnectedChange: (isConnected: boolean) => void;
  scheduleRetry: (run: () => void, pauseMs: number) => () => void;
  warn: (text: string) => void;
}): () => void {
  let source: EventSourceLike;
  let cancelRetry = () => {};
  let retryPauseMs = FIRST_RETRY_PAUSE_MS;
  let mustStartOver = false;

  const open = () => {
    source = options.openEventSource();
    source.onopen = () => options.onConnectedChange(true);
    source.onerror = () => {
      options.onConnectedChange(false);
      if (source.readyState !== EVENT_SOURCE_CLOSED) return;
      source.close();
      mustStartOver = true;
      cancelRetry = options.scheduleRetry(open, retryPauseMs);
      retryPauseMs = Math.min(retryPauseMs * 2, MAX_RETRY_PAUSE_MS);
    };
    source.onmessage = (message) => {
      const decoded = parseAndValidateJson(SseEvent, message.data);
      if (!decoded.ok) return options.warn(`unreadable event, skipped: ${decoded.error}`);
      retryPauseMs = FIRST_RETRY_PAUSE_MS;
      // Only now, so the page keeps showing what it has until the new connection delivers.
      if (mustStartOver) options.onStartOver();
      mustStartOver = false;
      options.onEvent(decoded.value);
    };
  };
  open();
  return () => {
    cancelRetry();
    source.close();
  };
}

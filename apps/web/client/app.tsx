// The page: connects to the server, keeps each slot's view moving and says which slot is watched.
import { HEARTBEAT_INTERVAL_SECONDS } from "@exhibition/shared/keys";
import type { SseEvent } from "@exhibition/shared/events";
import { PageSettings } from "@exhibition/shared/settings";
import { useEffect, useReducer, useRef, useState } from "react";
import { Carousel } from "./carousel.tsx";
import { initialFocusedSlot } from "./carousel-order.ts";
import { connectToEvents, type EventSourceLike } from "./connection.ts";
import { advancePage, applySseEvent, emptyPage, type PageState } from "./page-state.ts";
import { SlotCard } from "./slot-card.tsx";

const SETTINGS_REFRESH_MS = 30_000; // D87
const SETTINGS_RETRY_MS = 2_000; // until the first answer, without which nothing is typed
const SHOW_CONNECTION_LOST_AFTER_MS = 3_000;

type PageAction =
  | { type: "event"; event: SseEvent }
  | { type: "start-over" }
  | { type: "time"; elapsedMs: number; revealRateCharsPerSecond: PageSettings["revealRateCharsPerSecond"] };

function updatePage(page: PageState, action: PageAction): PageState {
  if (action.type === "event") return applySseEvent(page, action.event);
  if (action.type === "start-over") return emptyPage;
  return advancePage(page, action.elapsedMs, action.revealRateCharsPerSecond);
}

type AppProps = {
  openEventSource: () => EventSourceLike;
  fetchSettings: () => Promise<unknown>;
  sendPresence: (focusedSlot: number) => void;
};

export function App({ openEventSource, fetchSettings, sendPresence }: AppProps) {
  const [page, dispatch] = useReducer(updatePage, emptyPage);
  const [chosenSlot, setChosenSlot] = useState<number>();
  const [isConnectionLost, setIsConnectionLost] = useState(false);
  const pageSettings = useRef<PageSettings>(undefined);
  const slotCount = page.slotStates.length;

  // The first slot states decide where a new visitor lands (S4.5).
  if (chosenSlot === undefined && slotCount > 0) setChosenSlot(initialFocusedSlot(page.slotStates));
  const focusedSlot = chosenSlot === undefined ? undefined : Math.min(chosenSlot, Math.max(0, slotCount - 1));

  useEffect(() => {
    let showConnectionLostTimer: ReturnType<typeof setTimeout> | undefined;
    const close = connectToEvents({
      openEventSource,
      onEvent: (event) => dispatch({ type: "event", event }),
      onStartOver: () => dispatch({ type: "start-over" }),
      onConnectedChange: (isConnected) => {
        if (isConnected) {
          clearTimeout(showConnectionLostTimer);
          showConnectionLostTimer = undefined;
          setIsConnectionLost(false);
        } else {
          showConnectionLostTimer ??= setTimeout(() => setIsConnectionLost(true), SHOW_CONNECTION_LOST_AFTER_MS);
        }
      },
      scheduleRetry: (run, pauseMs) => {
        const timer = setTimeout(run, pauseMs);
        return () => clearTimeout(timer);
      },
      warn: (text) => console.warn(text),
    });
    return () => {
      clearTimeout(showConnectionLostTimer);
      close();
    };
  }, [openEventSource]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isStopped = false;
    const refreshSettingsAndScheduleNext = async () => {
      try {
        pageSettings.current = PageSettings.parse(await fetchSettings());
      } catch (error) {
        console.warn("settings not read, keeping the previous ones", error);
      }
      if (!isStopped) timer = setTimeout(refreshSettingsAndScheduleNext, pageSettings.current ? SETTINGS_REFRESH_MS : SETTINGS_RETRY_MS);
    };
    void refreshSettingsAndScheduleNext();
    return () => {
      isStopped = true;
      clearTimeout(timer);
    };
  }, [fetchSettings]);

  // Moves typing and endings along, once per frame; a hidden tab gets no frames (D89).
  useEffect(() => {
    let frame: number;
    let previousMs: number | undefined;
    const advancePageEachFrame = (nowMs: number) => {
      if (previousMs !== undefined && pageSettings.current) {
        dispatch({ type: "time", elapsedMs: nowMs - previousMs, revealRateCharsPerSecond: pageSettings.current.revealRateCharsPerSecond });
      }
      previousMs = nowMs;
      frame = requestAnimationFrame(advancePageEachFrame);
    };
    frame = requestAnimationFrame(advancePageEachFrame);
    return () => cancelAnimationFrame(frame);
  }, []);

  // Presence: at once on a change of focus or visibility, then every few seconds (D21).
  useEffect(() => {
    if (focusedSlot === undefined) return;
    const sendPresenceIfVisible = () => {
      if (document.visibilityState === "visible") sendPresence(focusedSlot);
    };
    sendPresenceIfVisible();
    const timer = setInterval(sendPresenceIfVisible, HEARTBEAT_INTERVAL_SECONDS * 1000);
    document.addEventListener("visibilitychange", sendPresenceIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sendPresenceIfVisible);
    };
  }, [focusedSlot, sendPresence]);

  return (
    <>
      <header>
        <h1>Explorer &amp; Pretender</h1>
        {isConnectionLost && (
          <p className="connection-lost">
            <span className="dot" /> reconnecting…
          </p>
        )}
      </header>
      <main className="frame">
        {focusedSlot !== undefined && (
          <Carousel
            slotCount={slotCount}
            focusedSlot={focusedSlot}
            onFocus={setChosenSlot}
            renderCard={(slot) => {
              const state = page.slotStates[slot];
              const view = page.slotViews[slot];
              return state && view ? <SlotCard slot={state} view={view} /> : null;
            }}
          />
        )}
      </main>
    </>
  );
}

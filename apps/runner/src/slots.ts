// The slot loops (architecture 6.1, 6.2): each slot is checked once a second, a *tick*,
// and moves between idle, running, intermission and sleeping. The runner is the only
// writer of slot state (D24 keeps it to one runner), so the state here is the truth.
// Every change writes every slot's state to Valkey as one event (D65), for the web server
// and for the next runner after a restart. Doesn't touch the network itself: Valkey, the
// Sessions and the clock are passed in.
import { type Ending, errorFields, type Logger, type SlotStateWithSession, utcDate } from "@exhibition/shared";
import { log as defaultLog } from "./log.ts";
import { SlotStatesWriter } from "./slot-states-writer.ts";
import type { ValkeyStore } from "./store.ts";

export type RunSession = (slotIndex: number, sessionId: string, signal: AbortSignal) => Promise<Ending>;

export type SlotLoopsOptions = {
  store: ValkeyStore;
  slotCount: number;
  endingAndIntermissionSeconds: number;
  dailySpendCapDollars: number;
  slotStatesRetryPauseMs: number; // the pause before writing the slot states again after a failure
  nowMs: () => number; // since the epoch
  runSession: RunSession;
  newSessionId?: () => string;
  log?: Logger;
};

// Why the runner stopped a Session: nobody was present, presence couldn't be checked,
// or the runner is shutting down.
type StopReason = "absent" | "presence-unknown" | "shutdown";

// A Session that has ended, and why.
type EndedSession = { sessionId: string; ending: Ending; stopReason?: StopReason };

type Running = {
  state: "running";
  sessionId: string;
  abortController: AbortController;
  stopReason?: StopReason;
  endingHandled: Promise<void>;
};

type Intermission = {
  state: "intermission";
  sessionId?: string;
  intermissionEndsAtMs: number;
  // An ending that couldn't be written to Valkey yet; the next tick tries again.
  unrecordedEnding?: EndedSession;
};

type Slot = { state: "idle" } | Running | Intermission | { state: "sleeping" };

export class SlotLoops {
  private readonly slotStates: Slot[];
  private readonly lastTickAtMsBySlot: number[];
  private readonly log: Logger;
  private readonly newSessionId: () => string;
  private readonly slotStatesWriter: SlotStatesWriter;
  private stopping = false;
  private readonly ticksInFlight = new Set<Promise<void>>();

  constructor(private readonly options: SlotLoopsOptions) {
    this.slotStates = Array.from({ length: options.slotCount }, (): Slot => ({ state: "idle" }));
    this.lastTickAtMsBySlot = Array.from({ length: options.slotCount }, () => 0);
    this.log = options.log ?? defaultLog;
    this.newSessionId = options.newSessionId ?? (() => crypto.randomUUID());
    this.slotStatesWriter = new SlotStatesWriter({
      currentSlotStates: () => this.slotStatesForValkey(),
      write: (slots) => options.store.writeSlotStates(slots),
      retryPauseMs: options.slotStatesRetryPauseMs,
      log: this.log,
    });
  }

  // On start-up: picks up the slot states a previous runner left (architecture 9), and
  // writes every slot's state, so the list has the current slot count (D65).
  async resumePreviousSlotStates(): Promise<void> {
    const { store, slotCount } = this.options;
    const previousStates = (await store.readSlotStates()) ?? [];
    // First end every Session left running, without changing any slot state, so that if
    // one fails, the retry still reads the previous states as they were. Only a crash
    // leaves a slot running: a clean shutdown moves it to its intermission. A slot beyond
    // a lowered count gets its Session ended too, and drops out of the list.
    for (const [slotIndex, previousState] of previousStates.entries()) {
      if (previousState.state === "running" && previousState.sessionId) {
        await this.endIfUnended(slotIndex, previousState.sessionId);
      }
    }
    for (let slotIndex = 0; slotIndex < slotCount; slotIndex++) {
      const previousState = previousStates[slotIndex];
      switch (previousState?.state) {
        case "running":
        case "intermission":
          void this.setSlotState(slotIndex, this.intermissionStartingNow(previousState.sessionId));
          break;
        case "sleeping":
          void this.setSlotState(slotIndex, { state: "sleeping" });
          break;
        default:
          void this.setSlotState(slotIndex, { state: "idle" });
      }
    }
    await this.whenSlotStatesWritten();
    // The loops start now: until each has ticked once, they count as having just ticked.
    this.lastTickAtMsBySlot.fill(this.options.nowMs());
  }

  async tickAll(): Promise<void> {
    await Promise.all(this.slotStates.map((_, slotIndex) => this.tick(slotIndex)));
  }

  // One check of a slot. Errors are logged, and the next tick tries again.
  async tick(slotIndex: number): Promise<void> {
    const ticked = this.checkSlot(slotIndex);
    this.ticksInFlight.add(ticked);
    await ticked;
    this.ticksInFlight.delete(ticked);
  }

  private async checkSlot(slotIndex: number): Promise<void> {
    try {
      if (!this.stopping) await this.advanceSlot(slotIndex);
      else await this.advanceSlotWhileStopping(slotIndex);
    } catch (error) {
      this.log.error("slot check failed", { slot: slotIndex, ...errorFields(error) });
    } finally {
      this.lastTickAtMsBySlot[slotIndex] = this.options.nowMs();
    }
  }

  // When each slot last finished a tick, for the liveness probe.
  lastTickAtMs(): number[] {
    return [...this.lastTickAtMsBySlot];
  }

  // Resolves once the slot's running Session, if any, has ended and its ending is handled.
  async whenSessionEnded(slotIndex: number): Promise<void> {
    const slot = this.slotStates[slotIndex];
    if (slot?.state === "running") await slot.endingHandled;
  }

  // Resolves once Valkey has every slot's latest state.
  whenSlotStatesWritten(): Promise<void> {
    return this.slotStatesWriter.whenWritten();
  }

  // Starts no new Sessions, and waits up to waitForSessionsSeconds for the running ones to
  // end (D104). Ticks meanwhile still stop a Session nobody is present for. Sessions still
  // running after the wait end as interrupted and start their intermission (architecture 9).
  async shutdown(waitForSessionsSeconds: number): Promise<void> {
    this.stopping = true;
    // A tick may be starting a Session: once it has, that Session counts as running too.
    await Promise.all(this.ticksInFlight);
    const running = this.slotStates.filter((slot): slot is Running => slot.state === "running");
    const allEnded = Promise.all(running.map((slot) => slot.endingHandled));
    let waitTimer: Timer | undefined;
    const waitIsOver = new Promise<void>((resolve) => {
      waitTimer = setTimeout(resolve, waitForSessionsSeconds * 1000);
    });
    await Promise.race([allEnded, waitIsOver]);
    clearTimeout(waitTimer);
    for (const slot of running) this.stop(slot, "shutdown");
    await allEnded;
    await this.slotStatesWriter.whenWritten();
  }

  // While shutting down, a running Session is still stopped when nobody is present, and an
  // ending that couldn't be recorded is tried again; nothing new starts.
  private async advanceSlotWhileStopping(slotIndex: number): Promise<void> {
    const slot = this.slotStates[slotIndex];
    if (slot?.state === "running") await this.stopUnlessPresenceConfirmed(slot);
    else if (slot?.state === "intermission" && slot.unrecordedEnding) await this.endSessionAndSetNextState(slotIndex, slot.unrecordedEnding);
  }

  private async advanceSlot(slotIndex: number): Promise<void> {
    const { store, nowMs } = this.options;
    const slot = this.slotStates[slotIndex];
    if (!slot) throw new Error(`No slot ${slotIndex}`);
    switch (slot.state) {
      case "idle":
        if (await this.isMachineSleeping()) void this.setSlotState(slotIndex, { state: "sleeping" });
        else if (await store.isWatched(slotIndex)) await this.startSession(slotIndex);
        return;
      case "running":
        await this.stopUnlessPresenceConfirmed(slot);
        return;
      case "intermission":
        if (slot.unrecordedEnding) await this.endSessionAndSetNextState(slotIndex, slot.unrecordedEnding);
        else if (await this.isMachineSleeping()) void this.setSlotState(slotIndex, { state: "sleeping" });
        else if (nowMs() >= slot.intermissionEndsAtMs) {
          if (await store.isWatched(slotIndex)) await this.startSession(slotIndex);
          else void this.setSlotState(slotIndex, { state: "idle" });
        }
        return;
      case "sleeping":
        if (!(await this.isMachineSleeping())) void this.setSlotState(slotIndex, { state: "idle" });
        return;
    }
  }

  // The machine sleeps once the day's spend reaches the cap, or once the provider
  // refused a call because the key's daily limit or the prepaid credit is spent (S6.2,
  // D59). The date is always today's in UTC, so sleeping ends at midnight.
  private async isMachineSleeping(): Promise<boolean> {
    const { store, nowMs, dailySpendCapDollars } = this.options;
    const date = utcDate(new Date(nowMs()));
    return (await store.isSleeping(date)) || (await store.readSpendDollars(date)) >= dailySpendCapDollars;
  }

  // Nobody present, or presence can't be checked because of an error: stop the Session
  // (runner component doc, section 2.5).
  private async stopUnlessPresenceConfirmed(slot: Running): Promise<void> {
    let present: boolean;
    try {
      present = await this.options.store.isPresent();
    } catch (error) {
      this.stop(slot, "presence-unknown");
      throw error;
    }
    if (!present) this.stop(slot, "absent");
  }

  private stop(slot: Running, reason: StopReason): void {
    slot.stopReason ??= reason;
    slot.abortController.abort();
  }

  // Announces a new Session: the stream first, then the slot state, so the stream
  // exists before anyone is told about it (architecture 6.2).
  private async startSession(slotIndex: number): Promise<void> {
    const { store, runSession } = this.options;
    const sessionId = this.newSessionId();
    await store.startSession(sessionId, slotIndex);
    const abortController = new AbortController();
    const running: Running = { state: "running", sessionId, abortController, endingHandled: Promise.resolve() };
    // The conversation starts once Valkey shows the slot running, however long that
    // takes, so it only starts once everyone can know about it. endingHandled covers the
    // wait too, so a shutdown meanwhile waits for this Session's ending; the conversation
    // then never starts, since a stopping runner starts nothing new (D104).
    const announced = this.setSlotState(slotIndex, running);
    running.endingHandled = announced
      .then((): Promise<Ending> => {
        if (this.stopping) this.stop(running, "shutdown");
        if (abortController.signal.aborted) return Promise.resolve("interrupted");
        this.log.info("Session started", { slot: slotIndex, sessionId });
        return runSession(slotIndex, sessionId, abortController.signal);
      })
      .catch((error): Ending => {
        this.log.error("Session failed", { slot: slotIndex, sessionId, ...errorFields(error) });
        return "interrupted";
      })
      .then((ending) => {
        // The conversation only knows it was stopped. A Session that had already reached
        // another ending keeps it.
        const recordedEnding = ending === "interrupted" && running.stopReason === "absent" ? "no-viewers" : ending;
        this.log.info("Session ended", { slot: slotIndex, sessionId, ending: recordedEnding });
        return this.endSessionAndSetNextState(slotIndex, { sessionId, ending: recordedEnding, stopReason: running.stopReason });
      });
    await announced;
  }

  // Writes the ending, then moves the slot on: to idle if nobody is there to see the
  // ending, to sleeping if the machine sleeps now, otherwise to the intermission. If a
  // write fails, the slot waits in its intermission and the next tick tries again, so
  // the stream still gets its session-end and its expiry.
  private async endSessionAndSetNextState(slotIndex: number, endedSession: EndedSession): Promise<void> {
    const { store, nowMs } = this.options;
    try {
      // Safe to repeat: a retry may find that the earlier try got as far as session-end.
      await store.endSessionUnlessEnded(endedSession.sessionId, endedSession.ending);
      if (endedSession.ending === "sleeping") await store.setSleeping(utcDate(new Date(nowMs())));
      if (endedSession.stopReason === "absent" || endedSession.stopReason === "presence-unknown") void this.setSlotState(slotIndex, { state: "idle" });
      else if (endedSession.stopReason !== "shutdown" && (await this.isMachineSleeping())) void this.setSlotState(slotIndex, { state: "sleeping" });
      else void this.setSlotState(slotIndex, this.intermissionStartingNow(endedSession.sessionId));
    } catch (error) {
      void this.setSlotState(slotIndex, { ...this.intermissionStartingNow(endedSession.sessionId), unrecordedEnding: endedSession });
      this.log.error("recording the ending failed", { slot: slotIndex, sessionId: endedSession.sessionId, ...errorFields(error) });
    }
  }

  // Ends a Session left by an earlier runner, unless it already has its session-end:
  // a runner can die between writing session-end and moving the slot on.
  private async endIfUnended(slotIndex: number, sessionId: string): Promise<void> {
    if (await this.options.store.endSessionUnlessEnded(sessionId, "interrupted")) {
      this.log.info("ended a Session left running", { slot: slotIndex, sessionId });
    }
  }

  private intermissionStartingNow(sessionId: string | undefined): Intermission {
    return {
      state: "intermission",
      ...(sessionId ? { sessionId } : {}),
      intermissionEndsAtMs: this.options.nowMs() + this.options.endingAndIntermissionSeconds * 1000,
    };
  }

  // Every change of a slot's state goes through here: it sets the state in memory, logs
  // it, and has every slot's state written to Valkey. Resolves once Valkey has it; starting a
  // Session waits for that (start-up and shutdown wait for the writer too). Other changes
  // don't, so a write that keeps failing doesn't hold up stopping a Session nobody
  // watches, or recording an ending.
  private setSlotState(slotIndex: number, nextState: Slot): Promise<void> {
    this.slotStates[slotIndex] = nextState;
    this.log.info(`slot ${nextState.state}`, { slot: slotIndex, sessionId: sessionIdOf(nextState) }); // JSON leaves out an unset sessionId
    return this.slotStatesWriter.writeChange();
  }

  private slotStatesForValkey(): SlotStateWithSession[] {
    // JSON leaves out an unset sessionId.
    return this.slotStates.map((slot) => ({ state: slot.state, sessionId: sessionIdOf(slot) }));
  }
}

// The slot's Session: set while it runs and during the intermission after it.
function sessionIdOf(slot: Slot): string | undefined {
  return slot.state === "running" || slot.state === "intermission" ? slot.sessionId : undefined;
}

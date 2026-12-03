// The reader loop (web component doc, section 2.2): one per pod. It follows the slots
// stream and the stream of each Session a slot shows, with one blocking read over all of
// them, and passes every new entry to its listeners, the pod's connection handlers.
import type { RedisClient } from "bun";
import {
  describeError,
  errorFields,
  fromStreamFields,
  type Logger,
  SessionEvent,
  SLOT_STATES_KEY,
  type SlotStateWithSession,
  SlotStatesEvent,
  sessionKey,
} from "@exhibition/shared";
import { z } from "zod";
import { compareIdsByMilliseconds } from "./stream-ids.ts";

export const StreamEvent = z.union([SessionEvent, SlotStatesEvent]);
export type StreamEvent = z.infer<typeof StreamEvent>;

// One entry of a stream, as the reader loop passes it on.
export type LiveEntry = { streamKey: string; id: string; event: StreamEvent };
export type Listener = (entry: LiveEntry) => void;

// The ID that means "from the beginning of the stream".
const FROM_THE_BEGINNING = "0-0";

type RawEntry = { streamKey: string; id: string; fields: string[] };

// The entries of one XREAD reply, flattened and ordered across streams by milliseconds only.
function entriesSortedByMilliseconds(reply: unknown): RawEntry[] {
  const entries: RawEntry[] = [];
  const streams = Array.isArray(reply) ? (reply as [string, unknown][]) : Object.entries(reply as Record<string, unknown>);
  for (const [streamKey, streamEntries] of streams) {
    for (const [id, fields] of streamEntries as [string, string[]][]) entries.push({ streamKey, id, fields });
  }
  return entries.sort((a, b) => compareIdsByMilliseconds(a.id, b.id));
}

export class ReaderLoop {
  // Each followed stream, with the ID of the last entry already passed on.
  private readonly lastIdByStream = new Map<string, string>();
  // Session streams whose session-end has been passed on.
  private readonly endedStreams = new Set<string>();
  private readonly listeners = new Set<Listener>();
  private slotStates: SlotStateWithSession[] | undefined;
  private isStopping = false;
  private isStarted = false;
  private running: Promise<void> | undefined;

  constructor(
    private readonly options: {
      // Used only by this loop, which closes it on stop(): a blocking read holds up its whole connection (section 2.1).
      client: RedisClient;
      log: Logger;
      blockMs: number; // how long one read waits for a new entry before it reads again
      // The pause after an error other than a dropped connection: this long after the first,
      // doubling with each further failed read in a row, up to the maximum.
      firstRetryPauseMs: number;
      maxRetryPauseMs: number;
    },
  ) {}

  // Every slot's state as last seen, or nothing before the first slot states.
  latestSlotStates(): SlotStateWithSession[] | undefined {
    return this.slotStates;
  }

  // True once start() has read where each stream stands, which waits for Valkey if it's away.
  hasStarted(): boolean {
    return this.isStarted;
  }

  // Passes every new entry to the listener from now on; returns the call that stops that.
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Begins each stream at its current last entry, so only new entries are passed on,
  // then starts reading. A stop() meanwhile ends the start without an error.
  async start(): Promise<void> {
    try {
      await this.readWhereStreamsStand();
    } catch (error) {
      // stop() closed the connection, which fails the read this was waiting for.
      if (this.isStopping) return;
      throw error;
    }
    if (this.isStopping) return;
    this.isStarted = true;
    this.running = this.readUntilStopped();
  }

  private async readWhereStreamsStand(): Promise<void> {
    const lastSlotStates = await this.readLastEntry(SLOT_STATES_KEY);
    this.lastIdByStream.set(SLOT_STATES_KEY, lastSlotStates?.id ?? FROM_THE_BEGINNING);
    if (lastSlotStates?.event?.type === "slots") {
      this.slotStates = lastSlotStates.event.slots;
      for (const sessionId of this.sessionIdsInSlots()) {
        const key = sessionKey(sessionId);
        const lastEntry = await this.readLastEntry(key);
        this.lastIdByStream.set(key, lastEntry?.id ?? FROM_THE_BEGINNING);
        // The loop starts after this entry, so it will never pass the session-end on itself.
        if (lastEntry?.event?.type === "session-end") this.endedStreams.add(key);
      }
    }
  }

  // Closes the reader's connection, which fails the read under way even while Valkey is away
  // (it would otherwise wait in the client's offline queue), then resolves once the loop has
  // ended. The loop reads no more after this: its connection is gone.
  async stop(): Promise<void> {
    this.isStopping = true;
    this.options.client.close();
    await this.running;
  }

  private async readUntilStopped(): Promise<void> {
    const { client, log, blockMs, firstRetryPauseMs, maxRetryPauseMs } = this.options;
    let nextPauseMs = firstRetryPauseMs;
    while (!this.isStopping) {
      const keys = [...this.lastIdByStream.keys()];
      const ids = [...this.lastIdByStream.values()];
      try {
        const reply = await client.send("XREAD", ["BLOCK", String(blockMs), "STREAMS", ...keys, ...ids]);
        nextPauseMs = firstRetryPauseMs;
        if (reply) this.handleReadReply(reply);
      } catch (error) {
        if (this.isStopping) break;
        // A read already sent when the connection dropped fails like this; the client is
        // reconnecting, and the next read waits in its offline queue until it's back.
        if (describeError(error) === "Connection closed") {
          log.warn("reader: connection closed, reading again");
          continue;
        }
        log.error("reader: read failed, retrying", errorFields(error));
        await Bun.sleep(nextPauseMs);
        nextPauseMs = Math.min(nextPauseMs * 2, maxRetryPauseMs);
      }
    }
  }

  // Handles a read's entries one by one in the order they were written, across streams, as far
  // as the IDs tell: entries of the same millisecond keep the order the read returned them in
  // (the slots stream first), which is the order the connection handlers need. The steps are
  // taken for one entry at a time: all of them before the next entry's.
  private handleReadReply(reply: unknown): void {
    for (const rawEntry of entriesSortedByMilliseconds(reply)) {
      this.lastIdByStream.set(rawEntry.streamKey, rawEntry.id);
      const entry = this.decodeEntry(rawEntry);
      if (!entry) continue;
      if (entry.event.type === "slots") this.followSlotStates(entry.event.slots);
      if (entry.event.type === "session-end") this.endedStreams.add(entry.streamKey);
      this.publish(entry);
      this.stopFollowingEndedSessionsOutOfSlots();
    }
  }

  // The entry with its event, or nothing, and a warning in the log, if it can't be read.
  private decodeEntry({ streamKey, id, fields }: RawEntry): LiveEntry | undefined {
    const decoded = fromStreamFields(StreamEvent, fields);
    if (decoded.ok) return { streamKey, id, event: decoded.value };
    this.options.log.warn("reader: unreadable stream entry, skipped", { streamKey, id, error: decoded.error });
    return undefined;
  }

  private publish(entry: LiveEntry): void {
    for (const listener of this.listeners) listener(entry);
  }

  // A Session a slot newly shows is followed from its first entry: its session-start was
  // written before the slot state that shows it (architecture 6.2).
  private followSlotStates(slots: SlotStateWithSession[]): void {
    this.slotStates = slots;
    for (const sessionId of this.sessionIdsInSlots()) {
      const key = sessionKey(sessionId);
      if (!this.lastIdByStream.has(key)) this.lastIdByStream.set(key, FROM_THE_BEGINNING);
    }
  }

  private stopFollowingEndedSessionsOutOfSlots(): void {
    const inSlots = new Set([...this.sessionIdsInSlots()].map(sessionKey));
    for (const key of this.endedStreams) {
      if (inSlots.has(key)) continue;
      this.lastIdByStream.delete(key);
      this.endedStreams.delete(key);
    }
  }

  private sessionIdsInSlots(): Set<string> {
    return new Set((this.slotStates ?? []).flatMap((slot) => (slot.sessionId ? [slot.sessionId] : [])));
  }

  // The stream's last entry: its ID, and its event unless it can't be read.
  private async readLastEntry(key: string): Promise<{ id: string; event?: StreamEvent } | undefined> {
    const [entry] = (await this.options.client.xrevrange(key, "+", "-", "COUNT", "1")) ?? [];
    if (!entry) return undefined;
    const [id, fields] = entry;
    const decoded = fromStreamFields(StreamEvent, fields);
    if (decoded.ok) return { id, event: decoded.value };
    this.options.log.warn("reader: unreadable stream entry, skipped", { streamKey: key, id, error: decoded.error });
    return { id };
  }
}

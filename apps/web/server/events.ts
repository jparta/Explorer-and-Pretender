// A browser's connection, GET /events (web component doc, section 2.3): every slot's
// state, then what the browser missed, then the reader loop's new entries, with no gaps
// and no repeats.
import type { RedisClient } from "bun";
import { fromStreamFields, type Logger, SLOT_STATES_KEY, type SlotStateWithSession, sessionKey } from "@exhibition/shared";
import { type Cursor, formatCursor, parseCursor } from "./cursor.ts";
import { type LiveEntry, type ReaderLoop, StreamEvent } from "./reader.ts";
import { compareIdsWithinStream } from "./stream-ids.ts";

const SESSION_KEY_PREFIX = sessionKey("");

// Sends one SSE message: the event as JSON, with the cursor as its id.
export type SendMessage = (message: { data: string; id: string }) => Promise<void>;

export class ConnectionHandler {
  // The ID of the last entry sent from each stream: slots, and each Session's.
  private readonly lastSentIdByStream = new Map<string, string>();
  private cursor: Cursor = [];
  // Which slot shows each Session, from the slot states sent and the cursor.
  private readonly slotBySession = new Map<string, number>();
  private held: LiveEntry[] | undefined = [];
  private sending: Promise<void> = Promise.resolve();
  private unsubscribe: () => void = () => {};

  constructor(
    private readonly options: { commandsClient: RedisClient; reader: ReaderLoop; send: SendMessage; log: Logger },
  ) {}

  // Steps 1–4 of section 2.3. lastEventId is the cursor the browser sent back, in Last-Event-ID
  // or, after a reload, in the address (D92); undefined if none.
  async start(lastEventId: string | undefined): Promise<void> {
    // 1. Subscribe first, holding the new entries until the catch-up has been sent.
    this.unsubscribe = this.options.reader.subscribe((entry) => {
      if (this.held) this.held.push(entry);
      else this.sending = this.sending.then(() => this.sendIfNew(entry));
    });

    // 2. Every slot's state.
    const [lastSlotStates] = (await this.options.commandsClient.xrevrange(SLOT_STATES_KEY, "+", "-", "COUNT", "1")) ?? [];
    const slotStates = lastSlotStates ? this.decode(SLOT_STATES_KEY, lastSlotStates) : undefined;
    const slots = slotStates?.event.type === "slots" ? slotStates.event.slots : [];

    // The browser's cursor, if it sent one, as far as it fits these slots. This connection's own
    // cursor starts as a copy of it, so the slot states, sent next, still carry the position
    // the browser already holds for every slot.
    const previousCursor = this.readBrowserCursor(lastEventId, slots.length);
    this.cursor = [...previousCursor];
    if (slotStates?.event.type === "slots") await this.sendIfNew(slotStates);

    // 3. Each slot's catch-up, from the browser's cursor.
    for (const [slotIndex, slot] of slots.entries()) await this.catchUp(slotIndex, slot, previousCursor[slotIndex]);

    // 4. The held entries, then each new one as it arrives. Entries that arrive meanwhile
    // join the held list, and the loop sends them too; only once it's empty do new ones
    // go straight to the browser, so they can't overtake held ones.
    for (const entry of this.held ?? []) await this.sendIfNew(entry);
    this.held = undefined;
  }

  stop(): void {
    this.unsubscribe();
  }

  // The cursor the browser sent back; none if it sent none or it can't be read.
  private readBrowserCursor(lastEventId: string | undefined, slotCount: number): Cursor {
    if (!lastEventId) return [];
    const parsed = parseCursor(lastEventId, slotCount);
    if (parsed) return parsed;
    this.options.log.warn("unreadable cursor, sending what a new viewer gets", { cursor: lastEventId });
    return [];
  }

  // The three cases of architecture 5.1 for one slot.
  private async catchUp(slotIndex: number, slot: SlotStateWithSession, previous: Cursor[number]): Promise<void> {
    const current = slot.sessionId;
    if (previous && previous.sessionId === current) {
      for (const entry of await this.readStream(sessionKey(previous.sessionId), `(${previous.lastId}`)) await this.sendIfNew(entry, slotIndex);
      return;
    }
    if (previous) {
      // The Session the browser was showing has ended: the rest of it, if its stream is still there.
      for (const entry of await this.readStream(sessionKey(previous.sessionId), `(${previous.lastId}`)) await this.sendIfNew(entry, slotIndex);
    }
    if (current) {
      // As for a new viewer: session-start, then the latest message and anything after it (S4.8).
      const entries = await this.readStream(sessionKey(current), "-");
      const latestMessageIndex = entries.findLastIndex((entry) => entry.event.type === "message");
      const [first] = entries;
      if (first?.event.type === "session-start") await this.sendIfNew(first, slotIndex);
      for (const entry of entries.slice(Math.max(latestMessageIndex, 1))) await this.sendIfNew(entry, slotIndex);
    }
  }

  // Sends an entry unless one at least as new from its stream was sent already. slotIndex
  // says which slot a Session entry belongs to, when the slot states don't say yet.
  private async sendIfNew(entry: LiveEntry, slotIndex?: number): Promise<void> {
    const lastSentId = this.lastSentIdByStream.get(entry.streamKey);
    if (lastSentId && compareIdsWithinStream(entry.id, lastSentId) <= 0) return;

    const { event } = entry;
    if (event.type === "slots") {
      this.lastSentIdByStream.set(entry.streamKey, entry.id);
      for (const [index, slot] of event.slots.entries()) {
        if (slot.sessionId) this.slotBySession.set(slot.sessionId, index);
        else this.cursor[index] = undefined;
      }
      this.cursor.length = event.slots.length;
      await this.options.send({ data: JSON.stringify(event), id: formatCursor(this.cursor) });
      return;
    }
    const sessionId = entry.streamKey.slice(SESSION_KEY_PREFIX.length);
    const slot = slotIndex ?? this.slotBySession.get(sessionId);
    if (slot === undefined) return;
    this.lastSentIdByStream.set(entry.streamKey, entry.id);
    this.slotBySession.set(sessionId, slot);
    this.cursor[slot] = { sessionId, lastId: entry.id };
    await this.options.send({ data: JSON.stringify({ ...event, slot }), id: formatCursor(this.cursor) });
  }

  // The stream's entries from start ("-" for the beginning, "(<id>" for after an entry).
  private async readStream(key: string, start: string): Promise<LiveEntry[]> {
    const entries = (await this.options.commandsClient.xrange(key, start, "+")) ?? [];
    return entries.flatMap((entry) => this.decode(key, entry) ?? []);
  }

  private decode(streamKey: string, [id, fields]: [string, string[]]): LiveEntry | undefined {
    const decoded = fromStreamFields(StreamEvent, fields);
    if (decoded.ok) return { streamKey, id, event: decoded.value };
    this.options.log.warn("unreadable stream entry, skipped", { streamKey, id, error: decoded.error });
    return undefined;
  }
}

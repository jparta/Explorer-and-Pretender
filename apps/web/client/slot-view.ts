// One slot's view (front end doc, section 1): the Session its card shows, how far the
// text has been typed, where the ending has got to and what comes between Sessions. Plain data, changed by server
// events and by passing time.
import type { Ending, Role, SessionEvent } from "@exhibition/shared";

const MAX_TYPING_STEP_MS = 100; // architecture 7: the display never hurries after a gap
// The runner's ENDING_AND_INTERMISSION_SECONDS includes these two (D90): change it with them.
const ENDING_SHOWN_MS = 5_000; // how long an ending stays before the fade
export const FADE_MS = 2_000;
const MIN_INTERMISSION_SHOWN_MS = 5_000; // after a fade, even if the next Session has arrived (S2.8)
const MIN_WAITING_CURSOR_SHOWN_MS = 2_000; // before a Session's first message is typed (S4.6)

// shownChars counts through the commentary text, if any, and then the text.
export type ViewMessage = { role: Role; commentary?: string; text: string; codephrase?: string; shownChars: number };

export const messageLengthChars = (message: Pick<ViewMessage, "commentary" | "text">) => (message.commentary?.length ?? 0) + message.text.length;

// shown: the ending is on screen; fading: the card is fading; black: it has faded.
export type EndingPhase = "shown" | "fading" | "black";

// How far a slot's Session had been typed when the page was left, so that a reload can
// show it up to there at once (D92).
export type SavedPlace = { sessionId: string; typedChars: number };

export type SessionView = {
  sessionId: string;
  messages: ViewMessage[];
  charsToShowAtOnce: number; // what is left of a saved place: shown untyped as messages arrive
  nextCharFraction: number; // the typed fraction of the next character
  ending?: Ending;
  endingPhase?: EndingPhase; // set once every message is typed
  endingElapsedMs: number;
};

export type SlotView = {
  session?: SessionView;
  savedPlace?: SavedPlace; // from before a reload, for the Session it names
  // Events of later Sessions, held until the shown one's ending is done.
  heldEvents: SessionEvent[];
  intermissionShownMs: number; // since the shown Session faded
  waitingCursorShownMs: number; // since the card last had text or an ending
};

export const emptySlotView: SlotView = { heldEvents: [], intermissionShownMs: 0, waitingCursorShownMs: 0 };

// A sleeping ending is done once it's on screen; the others once they have faded.
const isEndingDone = (session: SessionView) => session.endingPhase === (session.ending === "sleeping" ? "shown" : "black");

export const isIntermissionShownLongEnough = (view: SlotView) => view.intermissionShownMs >= MIN_INTERMISSION_SHOWN_MS;

// Whether the card still waits for the Session's first character, showing the cursor.
export const isWaitingForFirstText = (session: SessionView) =>
  session.endingPhase === undefined && session.messages.every((message) => message.shownChars === 0);

// A later Session may take the card: after a fade, only once the intermission has had its time.
const canNextSessionTakeCard = (view: SlotView) =>
  view.session !== undefined && isEndingDone(view.session) && (view.session.ending === "sleeping" || isIntermissionShownLongEnough(view));

const newSession = (sessionId: string, charsToShowAtOnce: number): SessionView => ({ sessionId, messages: [], charsToShowAtOnce, nextCharFraction: 0, endingElapsedMs: 0 });

export const typedCharsOf = (session: SessionView) => session.messages.reduce((total, message) => total + message.shownChars, 0);

export const placeTypedSoFar = (view: SlotView): SavedPlace | null =>
  view.session ? { sessionId: view.session.sessionId, typedChars: typedCharsOf(view.session) } : null;

export function applySessionEvent(view: SlotView, event: SessionEvent): SlotView {
  const { session } = view;
  if (view.heldEvents.length > 0) return { ...view, heldEvents: [...view.heldEvents, event] };
  if (event.type === "session-start") {
    if (session?.sessionId === event.sessionId) return view;
    // An ended Session keeps the card until its text, ending and intermission have been shown.
    const mustHoldNextSession = session?.ending !== undefined && !canNextSessionTakeCard(view);
    if (mustHoldNextSession) return { ...view, heldEvents: [event] };
    const charsToShowAtOnce = view.savedPlace?.sessionId === event.sessionId ? view.savedPlace.typedChars : 0;
    return { ...view, session: newSession(event.sessionId, charsToShowAtOnce), savedPlace: undefined, intermissionShownMs: 0 };
  }
  if (!session) return view;
  if (event.type === "session-end") return { ...view, session: { ...session, ending: event.ending } };
  const message = { role: event.role, commentary: event.commentary, text: event.text, codephrase: event.codephrase, shownChars: 0 };
  // Messages arrive in order, so earlier ones are already whole when this one takes its share.
  message.shownChars = Math.min(messageLengthChars(message), session.charsToShowAtOnce);
  const charsToShowAtOnce = session.charsToShowAtOnce - message.shownChars;
  return { ...view, session: { ...session, messages: [...session.messages, message], charsToShowAtOnce } };
}

// isCursorShown: whether the card shows the waiting cursor now, so that its time counts.
export function advanceSlotView(
  view: SlotView,
  elapsedMs: number,
  revealRateCharsPerSecond: Record<Role, number>,
  isCursorShown = true,
): SlotView {
  const { session } = view;
  const stepMs = Math.min(elapsedMs, MAX_TYPING_STEP_MS);
  if (session && isEndingDone(session)) return advanceBetweenSessions(view, stepMs, isCursorShown);
  if (!session) return isCursorShown ? addWaitingCursorTime(view, stepMs) : view;
  const index = session.messages.findIndex((message) => message.shownChars < messageLengthChars(message));
  const typingMessage = session.messages[index];
  if (isWaitingForFirstText(session) && view.waitingCursorShownMs < MIN_WAITING_CURSOR_SHOWN_MS && (typingMessage || !session.ending)) {
    return addWaitingCursorTime(view, stepMs);
  }
  let next = session;
  if (typingMessage) {
    const chars = session.nextCharFraction + (stepMs * revealRateCharsPerSecond[typingMessage.role]) / 1000;
    const wholeChars = Math.floor(chars + 1e-6); // the margin absorbs rounding in the sum
    const shownChars = Math.min(messageLengthChars(typingMessage), typingMessage.shownChars + wholeChars);
    const messages = session.messages.with(index, { ...typingMessage, shownChars });
    next = { ...session, messages, nextCharFraction: shownChars === messageLengthChars(typingMessage) ? 0 : chars - wholeChars };
  }
  if (next.ending && next.messages.every((message) => message.shownChars === messageLengthChars(message))) {
    // The step that finishes the text only shows the ending; its time counts as typing.
    next = advanceEnding(next, typingMessage ? 0 : stepMs);
  } else if (!typingMessage) {
    return view;
  }
  // From here the cursor's time is counted anew, for whatever is waited for next.
  return { ...view, session: next, waitingCursorShownMs: isEndingDone(next) ? 0 : view.waitingCursorShownMs };
}

// After the ending: the intermission has its time (none after a sleeping ending), then a
// held Session takes the card, and until one does the waiting cursor shows.
function advanceBetweenSessions(view: SlotView, stepMs: number, isCursorShown: boolean): SlotView {
  if (!canNextSessionTakeCard(view)) return { ...view, intermissionShownMs: view.intermissionShownMs + stepMs };
  if (view.heldEvents.length > 0) return takeNextSession(view);
  return isCursorShown ? addWaitingCursorTime(view, stepMs) : view;
}

// Returns the view itself once the cursor has had its time, so nothing is redrawn.
function addWaitingCursorTime(view: SlotView, stepMs: number): SlotView {
  if (view.waitingCursorShownMs >= MIN_WAITING_CURSOR_SHOWN_MS) return view;
  return { ...view, waitingCursorShownMs: view.waitingCursorShownMs + stepMs };
}

function advanceEnding(session: SessionView, stepMs: number): SessionView {
  const endingElapsedMs = session.endingElapsedMs + stepMs;
  let endingPhase: EndingPhase = "shown";
  if (session.ending !== "sleeping") {
    if (endingElapsedMs >= ENDING_SHOWN_MS + FADE_MS) endingPhase = "black";
    else if (endingElapsedMs >= ENDING_SHOWN_MS) endingPhase = "fading";
  }
  return { ...session, endingElapsedMs, endingPhase };
}

// Applies the held events to an empty view; those of a still later Session are held again.
function takeNextSession(view: SlotView): SlotView {
  return view.heldEvents.reduce(applySessionEvent, { ...emptySlotView, waitingCursorShownMs: view.waitingCursorShownMs });
}

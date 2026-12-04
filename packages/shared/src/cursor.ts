// The SSE cursor (architecture 5.1): per slot, the Session shown and the last entry sent,
// as in "0:9f2c@1763045000000-0;1:a71b@1763045012345-3;2:-". A slot showing nothing is "-".
// The web server writes and reads it; a reloaded page writes one too (D101).

export type SlotPosition = { sessionId: string; lastId: string } | undefined;
export type Cursor = SlotPosition[]; // by slot index

// The stream ID that means "from before the first entry".
export const FROM_THE_BEGINNING = "0-0";

// Whether a Session ID can stand in a cursor: its separators would garble it.
export const canStandInCursor = (sessionId: string) => /^[^@;]+$/.test(sessionId);

// The largest number either part of a stream ID can be, an unsigned 64-bit one.
const LARGEST_ID_PART = 2n ** 64n - 1n;

// Whether Valkey accepts "after this ID" for a "<milliseconds>-<sequence>" of digits: both
// parts fit, and it isn't the very last ID, which nothing can come after.
function canReadAfter(id: string): boolean {
  const [ms = 0n, sequence = 0n] = id.split("-").map(BigInt);
  const isLastPossibleId = ms === LARGEST_ID_PART && sequence === LARGEST_ID_PART;
  return ms <= LARGEST_ID_PART && sequence <= LARGEST_ID_PART && !isLastPossibleId;
}

export function formatCursor(cursor: Cursor): string {
  // Array.from visits every index; map would skip a slot that has never been set.
  return Array.from(cursor, (position, slotIndex) => `${slotIndex}:${position ? `${position.sessionId}@${position.lastId}` : "-"}`).join(";");
}

// The cursor a browser sent back, or nothing if it can't be read. Parts for slots at or past
// slotCount are left out: the slot may have been removed, and a huge number would otherwise
// make the cursor as long as the number says.
export function parseCursor(text: string, slotCount: number): Cursor | undefined {
  const cursor: Cursor = [];
  for (const part of text.split(";")) {
    const match = /^(\d+):(?:-|([^@;]+)@(\d+-\d+))$/.exec(part);
    if (!match || (match[3] && !canReadAfter(match[3]))) return undefined;
    const slotIndex = Number(match[1]);
    if (slotIndex >= slotCount) continue;
    cursor[slotIndex] = match[2] && match[3] ? { sessionId: match[2], lastId: match[3] } : undefined;
  }
  return cursor;
}

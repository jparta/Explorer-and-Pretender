// The SSE cursor (architecture 5.1): per slot, the Session shown and the last entry sent,
// as in "0:9f2c@1763045000000-0;1:a71b@1763045012345-3;2:-". A slot showing nothing is "-".

export type SlotPosition = { sessionId: string; lastId: string } | undefined;
export type Cursor = SlotPosition[]; // by slot index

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
    if (!match) return undefined;
    const slotIndex = Number(match[1]);
    if (slotIndex >= slotCount) continue;
    cursor[slotIndex] = match[2] && match[3] ? { sessionId: match[2], lastId: match[3] } : undefined;
  }
  return cursor;
}

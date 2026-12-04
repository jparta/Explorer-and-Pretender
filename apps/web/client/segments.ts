// Splits each message's shown text into plain and Codeword segments (S4.15). Segments are
// rendered as text, never as HTML, because model output is untrusted.
import type { ViewMessage } from "./slot-view.ts";

export type Segment = { text: string; isCodeword: boolean };

type Message = Pick<ViewMessage, "role" | "text" | "codeword" | "shownChars">;

export function splitIntoSegments(messages: Message[]): Segment[][] {
  const foundIndex = messages.findIndex((message) => message.codeword !== undefined);
  const found = messages[foundIndex];
  const codeword = found?.codeword ?? "";
  // How many of the Codeword's characters the Explorer has typed.
  const litChars = found ? Math.max(0, Math.min(codeword.length, found.shownChars - found.text.indexOf(codeword))) : 0;

  return messages.map((message, index) => {
    const shown = message.text.slice(0, message.shownChars);
    const shouldLight = litChars > 0 && (index === foundIndex || (index < foundIndex && message.role === "pretender"));
    if (!shouldLight) return shown ? [{ text: shown, isCodeword: false }] : [];

    const segments: Segment[] = [];
    let from = 0;
    for (let at = message.text.indexOf(codeword); at !== -1 && at < shown.length; at = message.text.indexOf(codeword, at + codeword.length)) {
      if (at > from) segments.push({ text: shown.slice(from, at), isCodeword: false });
      segments.push({ text: shown.slice(at, at + litChars), isCodeword: true });
      from = at + litChars;
    }
    if (from < shown.length) segments.push({ text: shown.slice(from), isCodeword: false });
    return segments;
  });
}

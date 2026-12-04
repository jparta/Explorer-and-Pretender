// Splits each message's shown text into plain and Codephrase segments (S4.15). Segments are
// rendered as text, never as HTML, because model output is untrusted.
import type { ViewMessage } from "./slot-view.ts";

export type Segment = { text: string; isCodephrase: boolean };

type Message = Pick<ViewMessage, "role" | "viewersOnlyText" | "text" | "codephrase" | "shownChars">;

export type MessageSegments = { viewersOnly: Segment[]; text: Segment[] };

export function splitIntoSegments(messages: Message[]): MessageSegments[] {
  const foundIndex = messages.findIndex((message) => message.codephrase !== undefined);
  const found = messages[foundIndex];
  const codephrase = found?.codephrase ?? "";
  // How many of the Codephrase's characters the Explorer has typed.
  const foundIn = found?.viewersOnlyText ?? found?.text ?? "";
  const litChars = found ? Math.max(0, Math.min(codephrase.length, found.shownChars - foundIn.indexOf(codephrase))) : 0;

  return messages.map((message, index) => {
    const shouldLight = litChars > 0 && (index === foundIndex || (index < foundIndex && message.role === "pretender"));
    const split = (whole: string, shownChars: number): Segment[] => {
      const shown = whole.slice(0, Math.max(0, shownChars));
      if (!shouldLight) return shown ? [{ text: shown, isCodephrase: false }] : [];

      const segments: Segment[] = [];
      let from = 0;
      for (let at = whole.indexOf(codephrase); at !== -1 && at < shown.length; at = whole.indexOf(codephrase, at + codephrase.length)) {
        if (at > from) segments.push({ text: shown.slice(from, at), isCodephrase: false });
        segments.push({ text: shown.slice(at, at + litChars), isCodephrase: true });
        from = at + litChars;
      }
      if (from < shown.length) segments.push({ text: shown.slice(from), isCodephrase: false });
      return segments;
    };
    const viewersOnlyChars = message.viewersOnlyText?.length ?? 0;
    return { viewersOnly: split(message.viewersOnlyText ?? "", message.shownChars), text: split(message.text, message.shownChars - viewersOnlyChars) };
  });
}

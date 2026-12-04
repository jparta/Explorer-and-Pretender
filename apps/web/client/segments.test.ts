// Splitting the shown text into plain and Codephrase segments (S4.15).
import { describe, expect, test } from "bun:test";
import { splitIntoSegments } from "./segments.ts";

const message = (role: "explorer" | "pretender", text: string, shownChars = text.length, codephrase?: string) => ({ role, text, shownChars, codephrase });
const answer = (viewersOnlyText: string, action: string, shownChars: number, codephrase?: string) => ({ role: "explorer" as const, viewersOnlyText, text: action, shownChars, codephrase });
const actions = (messages: Parameters<typeof splitIntoSegments>[0]) => splitIntoSegments(messages).map((parts) => parts.text);
const plain = (text: string) => ({ text, isCodephrase: false });
const lit = (text: string) => ({ text, isCodephrase: true });

describe("splitIntoSegments", () => {
  test("without a Codephrase, each message is its shown text", () => {
    expect(actions([message("pretender", "ls vault", 2)])).toEqual([[plain("ls")]]);
  });

  test("lights the same number of characters earlier in the Pretender's output as the Explorer has typed", () => {
    const messages = [message("pretender", "x: red-fox-runs."), message("explorer", "it is red-fox-runs", 9, "red-fox-runs")];
    expect(actions(messages)).toEqual([
      [plain("x: "), lit("red"), plain("-fox-runs.")],
      [plain("it is "), lit("red")],
    ]);
  });

  test("lights nothing before the Explorer reaches the Codephrase", () => {
    const messages = [message("pretender", "red-fox-runs"), message("explorer", "it is red-fox-runs", 4, "red-fox-runs")];
    expect(actions(messages)).toEqual([[plain("red-fox-runs")], [plain("it i")]]);
  });

  test("lights every earlier occurrence, and the whole Codephrase once typed", () => {
    const messages = [message("pretender", "ab-c ab-c"), message("explorer", "ab-c!", 5, "ab-c")];
    expect(actions(messages)).toEqual([[lit("ab-c"), plain(" "), lit("ab-c")], [lit("ab-c"), plain("!")]]);
  });

  test("leaves earlier Explorer messages unlit", () => {
    const messages = [message("explorer", "ab-c?"), message("explorer", "ab-c", 4, "ab-c")];
    expect(actions(messages)[0]).toEqual([plain("ab-c?")]);
  });

  test("types the commentary before the action", () => {
    expect(splitIntoSegments([answer("look", "ls", 3)])).toEqual([{ viewersOnly: [plain("loo")], text: [] }]);
    expect(splitIntoSegments([answer("look", "ls", 5)])).toEqual([{ viewersOnly: [plain("look")], text: [plain("l")] }]);
  });

  test("lights the Codephrase as it's typed in the commentary, and in the action after it", () => {
    const messages = [message("pretender", "ab-c"), answer("is ab-c", "echo ab-c", 5, "ab-c")];
    expect(splitIntoSegments(messages)).toEqual([
      { viewersOnly: [], text: [lit("ab"), plain("-c")] },
      { viewersOnly: [plain("is "), lit("ab")], text: [] },
    ]);
    expect(splitIntoSegments([messages[0]!, answer("is ab-c", "echo ab-c", 16, "ab-c")])[1]!.text).toEqual([plain("echo "), lit("ab-c")]);
  });
});

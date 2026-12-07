// Splitting the shown text into plain and Codephrase segments (S4.15).
import { describe, expect, test } from "bun:test";
import { splitIntoSegments } from "./segments.ts";

const message = (role: "explorer" | "pretender", text: string, shownChars = text.length, codephrase?: string) => ({ role, text, shownChars, codephrase });
const answer = (commentary: string, action: string, shownChars: number, codephrase?: string) => ({ role: "explorer" as const, commentary, text: action, shownChars, codephrase });
const actions = (messages: Parameters<typeof splitIntoSegments>[0]) => splitIntoSegments(messages).map((parts) => parts.text);
const plain = (text: string) => ({ text, isCodephrase: false });
const lit = (text: string) => ({ text, isCodephrase: true });

describe("splitIntoSegments", () => {
  test("without a Codephrase, each message is its shown text", () => {
    expect(actions([message("pretender", "ls vault", 2)])).toEqual([[plain("ls")]]);
  });

  // The Explorer finds the Codephrase in its commentary, so these found messages have no action.
  const commentaries = (messages: Parameters<typeof splitIntoSegments>[0]) => splitIntoSegments(messages).map((parts) => parts.commentary);

  test("lights the same number of characters earlier in the Pretender's output as the Explorer has typed", () => {
    const messages = [message("pretender", "x: red-fox-runs."), answer("it is red-fox-runs", "", 9, "red-fox-runs")];
    expect(actions(messages)[0]).toEqual([plain("x: "), lit("red"), plain("-fox-runs.")]);
    expect(commentaries(messages)[1]).toEqual([plain("it is "), lit("red")]);
  });

  test("lights nothing before the Explorer reaches the Codephrase", () => {
    const messages = [message("pretender", "red-fox-runs"), answer("it is red-fox-runs", "", 4, "red-fox-runs")];
    expect(actions(messages)[0]).toEqual([plain("red-fox-runs")]);
    expect(commentaries(messages)[1]).toEqual([plain("it i")]);
  });

  test("lights every earlier occurrence, and the whole Codephrase once typed", () => {
    const messages = [message("pretender", "ab-c ab-c"), answer("ab-c!", "", 5, "ab-c")];
    expect(actions(messages)[0]).toEqual([lit("ab-c"), plain(" "), lit("ab-c")]);
    expect(commentaries(messages)[1]).toEqual([lit("ab-c"), plain("!")]);
  });

  test("leaves earlier Explorer messages unlit", () => {
    const messages = [message("explorer", "ab-c?"), answer("ab-c", "", 4, "ab-c")];
    expect(actions(messages)[0]).toEqual([plain("ab-c?")]);
  });

  test("types the commentary before the action", () => {
    expect(splitIntoSegments([answer("look", "ls", 3)])).toEqual([{ commentary: [plain("loo")], text: [] }]);
    expect(splitIntoSegments([answer("look", "ls", 5)])).toEqual([{ commentary: [plain("look")], text: [plain("l")] }]);
  });

  test("lights the Codephrase as it's typed in the commentary, and in the action after it", () => {
    const messages = [message("pretender", "ab-c"), answer("is ab-c", "echo ab-c", 5, "ab-c")];
    expect(splitIntoSegments(messages)).toEqual([
      { commentary: [], text: [lit("ab"), plain("-c")] },
      { commentary: [plain("is "), lit("ab")], text: [] },
    ]);
    expect(splitIntoSegments([messages[0]!, answer("is ab-c", "echo ab-c", 16, "ab-c")])[1]!.text).toEqual([plain("echo "), lit("ab-c")]);
  });

  test("lights the Codephrase found in the action alone as it's typed there (D120)", () => {
    const messages = [message("pretender", "ab-c"), answer("got it", "echo ab-c", 11, "ab-c")];
    expect(splitIntoSegments(messages)).toEqual([
      { commentary: [], text: [plain("ab-c")] },
      { commentary: [plain("got it")], text: [plain("echo ")] },
    ]);
    expect(splitIntoSegments([messages[0]!, answer("got it", "echo ab-c", 12, "ab-c")])).toEqual([
      { commentary: [], text: [lit("a"), plain("b-c")] },
      { commentary: [plain("got it")], text: [plain("echo "), lit("a")] },
    ]);
  });
});

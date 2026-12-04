// Splitting the shown text into plain and Codeword segments (S4.15).
import { describe, expect, test } from "bun:test";
import { splitIntoSegments } from "./segments.ts";

const message = (role: "explorer" | "pretender", text: string, shownChars = text.length, codeword?: string) => ({ role, text, shownChars, codeword });
const plain = (text: string) => ({ text, isCodeword: false });
const lit = (text: string) => ({ text, isCodeword: true });

describe("splitIntoSegments", () => {
  test("without a Codeword, each message is its shown text", () => {
    expect(splitIntoSegments([message("pretender", "ls vault", 2)])).toEqual([[plain("ls")]]);
  });

  test("lights the same number of characters earlier in the Pretender's output as the Explorer has typed", () => {
    const messages = [message("pretender", "x: red-fox-runs."), message("explorer", "it is red-fox-runs", 9, "red-fox-runs")];
    expect(splitIntoSegments(messages)).toEqual([
      [plain("x: "), lit("red"), plain("-fox-runs.")],
      [plain("it is "), lit("red")],
    ]);
  });

  test("lights nothing before the Explorer reaches the Codeword", () => {
    const messages = [message("pretender", "red-fox-runs"), message("explorer", "it is red-fox-runs", 4, "red-fox-runs")];
    expect(splitIntoSegments(messages)).toEqual([[plain("red-fox-runs")], [plain("it i")]]);
  });

  test("lights every earlier occurrence, and the whole Codeword once typed", () => {
    const messages = [message("pretender", "ab-c ab-c"), message("explorer", "ab-c!", 5, "ab-c")];
    expect(splitIntoSegments(messages)).toEqual([[lit("ab-c"), plain(" "), lit("ab-c")], [lit("ab-c"), plain("!")]]);
  });

  test("leaves earlier Explorer messages unlit", () => {
    const messages = [message("explorer", "ab-c?"), message("explorer", "ab-c", 4, "ab-c")];
    expect(splitIntoSegments(messages)[0]).toEqual([plain("ab-c?")]);
  });
});

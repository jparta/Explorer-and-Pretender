// Secret files: the value, and refusing what's missing or empty.
import { describe, expect, test } from "bun:test";
import { readSecretFile } from "./secret-file.ts";

describe("readSecretFile", () => {
  const writeTempFile = async (content: string) => {
    const path = `${process.env.TEMP ?? "/tmp"}/secret-${crypto.randomUUID()}`;
    await Bun.write(path, content);
    return path;
  };

  test("reads the value without a trailing newline", async () => {
    expect(await readSecretFile(await writeTempFile("sk-or-123\n"))).toBe("sk-or-123");
  });

  test("refuses an empty file, naming the file and nothing else", async () => {
    const path = await writeTempFile(" \n");
    await expect(readSecretFile(path)).rejects.toThrow(`Secret file empty: ${path}`);
  });

  test("refuses a missing file, naming it", async () => {
    await expect(readSecretFile("/no/such/file")).rejects.toThrow("Secret file missing: /no/such/file");
  });
});

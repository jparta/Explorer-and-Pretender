// The VM's Secrets (D130): what vm:create-secrets makes, and the files the key may live in.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { $ } from "bun";
import { generatedValkeyPasswordsSecret, llmApiSecretFromEnvFile } from "./scripts/vm-secrets.ts";

const decoded = (data: Record<string, string>) =>
  Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Buffer.from(value, "base64").toString()]));

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const isIgnoredByGit = async (path: string) => (await $`git -C ${repoRoot} check-ignore -q ${path}`.nothrow().quiet()).exitCode === 0;

test("every env file is ignored by git, whatever it's called, except the example", async () => {
  for (const path of [".env", "deploy/.env.vm", "deploy/tofu/.env", "deploy/vm-secrets.env", "apps/runner/local.env"]) {
    expect({ path, ignored: await isIgnoredByGit(path) }).toEqual({ path, ignored: true });
  }
  expect(await isIgnoredByGit(".env.example")).toBe(false);
});

test("the key's Secret is llm-api, with the key from the env file", () => {
  const secret = llmApiSecretFromEnvFile("# The VM's OpenRouter key\nLLM_API_KEY=sk-or-v1-abc123\n");
  expect(secret.metadata).toEqual({ name: "llm-api", namespace: "exhibition" });
  expect(decoded(secret.data)).toEqual({ LLM_API_KEY: "sk-or-v1-abc123" });
});

test("quotes around the key in the env file aren't part of the key", () => {
  for (const line of ['LLM_API_KEY="sk-or-v1-abc123"', "LLM_API_KEY='sk-or-v1-abc123'"]) {
    expect(decoded(llmApiSecretFromEnvFile(`${line}\n`).data)).toEqual({ LLM_API_KEY: "sk-or-v1-abc123" });
  }
});

test("an env file without a real key is refused", () => {
  expect(() => llmApiSecretFromEnvFile("# nothing yet\n")).toThrow("LLM_API_KEY");
  expect(() => llmApiSecretFromEnvFile("LLM_API_KEY=\n")).toThrow("LLM_API_KEY");
  expect(() => llmApiSecretFromEnvFile("LLM_API_KEY=...\n")).toThrow("LLM_API_KEY");
});

test("Valkey's passwords are generated for exactly the users that need one, random and long", async () => {
  const usersAcl = await Bun.file(`${repoRoot}deploy/base/valkey/users.acl`).text();
  const userLines = usersAcl.split("\n").filter((line) => line.startsWith("user "));
  const usersWithPasswords = userLines.flatMap((line) => [...line.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1] ?? ""))
    .sort();
  const secret = generatedValkeyPasswordsSecret();
  expect(secret.metadata).toEqual({ name: "valkey-passwords", namespace: "exhibition" });
  expect(Object.keys(secret.data).sort()).toEqual(usersWithPasswords);
  const passwords = Object.values(decoded(secret.data));
  for (const password of passwords) {
    // Valkey's start-up script puts them in with sed: letters, digits and hyphens only.
    expect(password).toMatch(/^[A-Za-z0-9-]{32,}$/);
  }
  expect(new Set(passwords).size).toBe(passwords.length);
  expect(generatedValkeyPasswordsSecret().data).not.toEqual(secret.data);
});

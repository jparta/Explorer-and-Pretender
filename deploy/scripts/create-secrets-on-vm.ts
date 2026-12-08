// Creates the VM's Secrets (D130): llm-api from deploy/.env.vm, and valkey-passwords, generated,
// only if it doesn't exist yet. A changed key restarts the runner, so it reads the new one.
// Run with `bun run vm:create-secrets`, after `bun run vm:apply-kubernetes-objects`.
// `--context <name>` uses that context of the default kubeconfig instead of the VM's, to try
// it on the local cluster.
import { join } from "node:path";
import { parseArgs } from "node:util";
import { $ } from "bun";
import { VM_CONTEXT, VM_KUBECONFIG_PATH } from "./kubeconfig-for-vm";
import { generatedValkeyPasswordsSecret, llmApiSecretFromEnvFile } from "./vm-secrets.ts";

const ENV_FILE_PATH = join(import.meta.dir, "..", ".env.vm");

const { values } = parseArgs({ options: { context: { type: "string" } } });
const target = values.context ? ["--context", values.context] : ["--kubeconfig", VM_KUBECONFIG_PATH, "--context", VM_CONTEXT];
const kubectl = (args: string[]) => $`kubectl ${target} ${args}`;
const fromStdin = (verb: "apply" | "create", manifest: object) =>
  $`kubectl ${target} ${verb} -f - < ${new Response(JSON.stringify(manifest))}`.text();

// Whether the resource exists. Any answer but "not found", such as an unreachable cluster,
// stops the script, so it's never taken to mean the resource is missing.
async function existsOrExit(resource: string[]): Promise<boolean> {
  const result = await kubectl(["get", ...resource]).nothrow().quiet();
  if (result.exitCode === 0) return true;
  if (result.stderr.toString().includes("NotFound")) return false;
  console.error(result.stderr.toString().trim());
  process.exit(1);
}

const envFile = Bun.file(ENV_FILE_PATH);
if (!(await envFile.exists())) {
  console.error(`No ${ENV_FILE_PATH}. Create it with one line: LLM_API_KEY=<the VM's OpenRouter key>`);
  process.exit(1);
}
let llmApiSecret: ReturnType<typeof llmApiSecretFromEnvFile>;
try {
  llmApiSecret = llmApiSecretFromEnvFile(await envFile.text());
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

if (!(await existsOrExit(["namespace", "exhibition"]))) {
  console.error("The exhibition namespace doesn't exist yet. Run bun run vm:apply-kubernetes-objects first.");
  process.exit(1);
}

const applied = await fromStdin("apply", llmApiSecret);
console.log(applied.trim());
// kubectl says "configured" when an existing Secret's content changed. A new Secret needs no
// restart: pods waiting for it start once it exists.
if (applied.includes("configured") && (await existsOrExit(["deployment/runner", "-n", "exhibition"]))) {
  await kubectl(["rollout", "restart", "deployment/runner", "-n", "exhibition"]);
}

if (await existsOrExit(["secret/valkey-passwords", "-n", "exhibition"])) {
  console.log("secret/valkey-passwords exists already; its passwords stay as they are.");
} else {
  // create, not apply: it fails rather than replace passwords that appeared meanwhile.
  console.log((await fromStdin("create", generatedValkeyPasswordsSecret())).trim());
}

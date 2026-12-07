// Runs OpenTofu in deploy/tofu with the deploy secrets loaded from deploy/tofu/.env (D117),
// which package.json passes to Bun: `bun run tofu plan`, `bun run tofu apply`.
import { join } from "node:path";

export const TOFU_DIR = join(import.meta.dir, "..", "tofu");

// The secrets OpenTofu needs that are missing or empty in the environment.
export function missingDeploySecrets(env: Record<string, string | undefined>): string[] {
  return ["DIGITALOCEAN_TOKEN", "TF_VAR_state_passphrase"].filter((name) => !env[name]);
}

// Exits with a message naming the missing secrets, if any.
export function exitUnlessDeploySecretsSet(): void {
  const missing = missingDeploySecrets(process.env);
  if (missing.length === 0) return;
  console.error(`Missing from deploy/tofu/.env: ${missing.join(", ")}. Copy .env.example to .env and fill it in.`);
  process.exit(1);
}

if (import.meta.main) {
  exitUnlessDeploySecretsSet();
  const tofu = Bun.spawn(["tofu", `-chdir=${TOFU_DIR}`, ...process.argv.slice(2)], { stdio: ["inherit", "inherit", "inherit"] });
  process.exit(await tofu.exited);
}

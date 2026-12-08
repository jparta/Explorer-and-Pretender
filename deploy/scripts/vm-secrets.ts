// The VM's two Secrets (D130), as manifests for `kubectl apply -f -` on stdin, so no key or
// password ever appears in a command line.
import { randomBytes } from "node:crypto";

const NAMESPACE = "exhibition";
// The users in deploy/base/valkey/users.acl that have a {{name}} password placeholder.
const VALKEY_USERS_WITH_PASSWORDS = ["runner", "web", "admin"];

type Secret = {
  apiVersion: "v1";
  kind: "Secret";
  metadata: { name: string; namespace: string };
  type: "Opaque";
  // Base64, as Kubernetes stores it: then `kubectl apply` of an unchanged key says "unchanged"
  // rather than "configured", which stringData would always say.
  data: Record<string, string>;
};

const secret = (name: string, values: Record<string, string>): Secret => ({
  apiVersion: "v1",
  kind: "Secret",
  metadata: { name, namespace: NAMESPACE },
  type: "Opaque",
  data: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Buffer.from(value).toString("base64")])),
});

// From deploy/.env.vm. Refuses an empty key or the example file's "...".
export function llmApiSecretFromEnvFile(envFileText: string): Secret {
  // One pair of matching quotes around the value, as many env files write it, is left out.
  const key = (envFileText.match(/^\s*LLM_API_KEY\s*=\s*(.*?)\s*$/m)?.[1] ?? "").replace(/^(["'])(.*)\1$/, "$2");
  if (key === "" || key === "...") {
    throw new Error("deploy/.env.vm has no LLM_API_KEY. Put the VM's OpenRouter key in it: LLM_API_KEY=<key>");
  }
  return secret("llm-api", { LLM_API_KEY: key });
}

// 32 random bytes each, as hex: letters and digits only, which Valkey's start-up script can
// put into the user list with sed.
export function generatedValkeyPasswordsSecret(): Secret {
  return secret("valkey-passwords", Object.fromEntries(VALKEY_USERS_WITH_PASSWORDS.map((user) => [user, randomBytes(32).toString("hex")])));
}

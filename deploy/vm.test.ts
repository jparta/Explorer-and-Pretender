// The VM's k3s settings agree with the manifests where neither k3s nor Kubernetes can check it.
import { expect, test } from "bun:test";

const repoRoot = new URL("../", import.meta.url);
const readText = (path: string) => Bun.file(new URL(path, repoRoot)).text();

// k3s's settings as cloud-init writes them on the VM: the file's content inside the cloud-config.
async function vmK3sSettings(): Promise<Record<string, unknown>> {
  const cloudConfig = Bun.YAML.parse(await readText("deploy/tofu/cloud-init.yaml.tftpl")) as {
    write_files: { path: string; content: string }[];
  };
  const settingsFile = cloudConfig.write_files.find((file) => file.path === "/etc/rancher/k3s/config.yaml");
  if (!settingsFile) throw new Error("cloud-init writes no /etc/rancher/k3s/config.yaml");
  return Bun.YAML.parse(settingsFile.content) as Record<string, unknown>;
}

test("the web server trusts X-Forwarded-For from exactly the VM's pod range, where Traefik runs (Gateway doc §3)", async () => {
  const kustomization = Bun.YAML.parse(await readText("deploy/base/web/kustomization.yaml")) as {
    configMapGenerator: { literals: string[] }[];
  };
  const literals = kustomization.configMapGenerator.flatMap((generator) => generator.literals);
  const trustedProxyCidr = literals.find((literal) => literal.startsWith("TRUSTED_PROXY_CIDR="))?.split("=")[1];
  expect((await vmK3sSettings())["cluster-cidr"]).toBe(trustedProxyCidr);
});

test("the API server's certificate names the reserved IP, so kubectl can connect through it (D115)", async () => {
  // OpenTofu's placeholder, filled in with the reserved IP when the droplet is created.
  const reservedIpPlaceholder = ["$", "{reserved_ip}"].join("");
  expect((await vmK3sSettings())["tls-san"]).toContain(reservedIpPlaceholder);
});

test("k3s keeps its IPv4-only defaults and never sets node-external-ip, which would hide visitors' addresses (D114, Gateway doc §3)", async () => {
  const settings = await vmK3sSettings();
  expect(settings["node-external-ip"]).toBeUndefined();
  expect(String(settings["cluster-cidr"])).not.toContain(":");
});

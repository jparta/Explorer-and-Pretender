// The local cluster's settings, where k3d can't check what we mean by them.
import { expect, test } from "bun:test";

test("the Gateway's local port answers only on this machine, not to other devices on its network (D122)", async () => {
  // cluster.yaml holds ctlptl's registry and cluster, one YAML document each.
  const documents = Bun.YAML.parse(await Bun.file(new URL("../cluster.yaml", import.meta.url)).text()) as {
    kind: string;
    k3d?: { v1alpha5Simple: { ports: { port: string }[] } };
  }[];
  const k3dSettings = documents.find((document) => document.kind === "Cluster")?.k3d?.v1alpha5Simple;
  const gatewayPort = k3dSettings?.ports.find((mapping) => mapping.port.endsWith(":80"));
  expect(gatewayPort?.port).toBe("127.0.0.1:8080:80");
});

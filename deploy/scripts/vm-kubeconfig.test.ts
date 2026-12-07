import { expect, test } from "bun:test";
import { kubeconfigForVm } from "./vm-kubeconfig-text";

// k3s's kubeconfig as it is on the VM, shortened.
const k3sKubeconfig = `apiVersion: v1
clusters:
- cluster:
    certificate-authority-data: Q0E=
    server: https://127.0.0.1:6443
  name: default
contexts:
- context:
    cluster: default
    user: default
  name: default
current-context: default
kind: Config
users:
- name: default
  user:
    client-certificate-data: Q0VSVA==
    client-key-data: S0VZ
`;

test("the VM's kubeconfig points at the reserved IP, under the name exhibition-vm, with k3s's certificates kept", () => {
  const kubeconfig = Bun.YAML.parse(kubeconfigForVm(k3sKubeconfig, "203.0.113.9")) as {
    clusters: { name: string; cluster: { server: string; "certificate-authority-data": string } }[];
    contexts: { name: string; context: { cluster: string; user: string } }[];
    "current-context": string;
    users: { name: string; user: { "client-key-data": string } }[];
  };
  expect(kubeconfig.clusters[0]?.cluster.server).toBe("https://203.0.113.9:6443");
  expect(kubeconfig.clusters[0]?.cluster["certificate-authority-data"]).toBe("Q0E=");
  expect(kubeconfig.users[0]?.user["client-key-data"]).toBe("S0VZ");
  expect(kubeconfig["current-context"]).toBe("exhibition-vm");
  expect(kubeconfig.contexts[0]).toEqual({ name: "exhibition-vm", context: { cluster: "exhibition-vm", user: "exhibition-vm" } });
  expect(kubeconfig.clusters[0]?.name).toBe("exhibition-vm");
  expect(kubeconfig.users[0]?.name).toBe("exhibition-vm");
});

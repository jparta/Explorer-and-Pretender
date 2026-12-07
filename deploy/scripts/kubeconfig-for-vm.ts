// The kubeconfig k3s writes on the VM, made usable from the author's machine (VM doc §4).
import { homedir } from "node:os";
import { join } from "node:path";
type Kubeconfig = {
  clusters: { name: string; cluster: { server: string } }[];
  contexts: { name: string; context: { cluster: string; user: string } }[];
  "current-context": string;
  users: { name: string }[];
};

export const VM_CONTEXT = "exhibition-vm";
// A file of its own, so that kubectl and Tilt never reach the VM by accident (D121).
export const VM_KUBECONFIG_PATH = join(homedir(), ".kube", "exhibition-vm.yaml");

// k3s's kubeconfig points at 127.0.0.1 and names everything "default". This one points at the
// reserved IP and names everything exhibition-vm, so its context is unmistakable. It's written
// as JSON, which kubectl reads like YAML.
export function kubeconfigForVm(k3sKubeconfig: string, reservedIp: string): string {
  const kubeconfig = Bun.YAML.parse(k3sKubeconfig) as Kubeconfig;
  for (const entry of kubeconfig.clusters) {
    entry.name = VM_CONTEXT;
    entry.cluster.server = `https://${reservedIp}:6443`;
  }
  for (const entry of kubeconfig.contexts) entry.context = { cluster: VM_CONTEXT, user: VM_CONTEXT };
  for (const entry of [...kubeconfig.contexts, ...kubeconfig.users]) entry.name = VM_CONTEXT;
  kubeconfig["current-context"] = VM_CONTEXT;
  return JSON.stringify(kubeconfig, null, 2);
}

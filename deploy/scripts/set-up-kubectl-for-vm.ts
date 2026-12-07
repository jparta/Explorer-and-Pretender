// Fetches the VM's kubeconfig into ~/.kube/exhibition-vm.yaml, a file of its own, so that
// kubectl and Tilt never reach the VM by accident (D121), and checks that the node answers.
// Run with `bun run vm:set-up-kubectl` once k3s has started on a new VM.
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { $ } from "bun";
import { exitUnlessDeploySecretsSet, TOFU_DIR } from "./tofu";
import { kubeconfigForVm, VM_KUBECONFIG_PATH } from "./kubeconfig-for-vm";

exitUnlessDeploySecretsSet();
const reservedIp = (await $`tofu -chdir=${TOFU_DIR} output -raw reserved_ip`.text()).trim();
const sshKeyPath = (await $`tofu -chdir=${TOFU_DIR} output -raw ssh_private_key_path`.text()).trim();
// accept-new trusts the VM's host key the first time and refuses a changed one later. After a
// rebuild the key changes: remove the old one with `ssh-keygen -R <reserved IP>`.
const ssh = await $`ssh -i ${sshKeyPath} -o StrictHostKeyChecking=accept-new root@${reservedIp} cat /etc/rancher/k3s/k3s.yaml`.nothrow().quiet();
if (ssh.exitCode !== 0) {
  const sshError = ssh.stderr.toString().trim();
  const hint = sshError.includes("No such file") ? "k3s hasn't finished installing yet; try again in a minute." : "SSH failed; see above.";
  console.error(`${sshError}
${hint}`);
  process.exit(1);
}
const k3sKubeconfig = ssh.stdout.toString();
await mkdir(dirname(VM_KUBECONFIG_PATH), { recursive: true });
await Bun.write(VM_KUBECONFIG_PATH, kubeconfigForVm(k3sKubeconfig, reservedIp));
console.log(`Wrote ${VM_KUBECONFIG_PATH}`);
await $`kubectl --kubeconfig ${VM_KUBECONFIG_PATH} get nodes`;
console.log(`For kubectl in this shell: $env:KUBECONFIG = "${VM_KUBECONFIG_PATH}"`);

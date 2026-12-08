// Applies everything the VM runs, in the order it needs (D108, D124): the shared add-ons,
// cert-manager, its issuers once cert-manager's resource types exist and its webhook
// answers, then the exhibition. Always with the VM's own kubeconfig and context, so it
// never reaches the local cluster. Run with `bun run vm:apply-kubernetes-objects`.
import { join } from "node:path";
import { $ } from "bun";
import { VM_CONTEXT, VM_KUBECONFIG_PATH } from "./kubeconfig-for-vm";

const DEPLOY_DIR = join(import.meta.dir, "..");
const WAIT_SECONDS = 300;

const kubectl = (args: string[]) => $`kubectl --kubeconfig ${VM_KUBECONFIG_PATH} --context ${VM_CONTEXT} ${args}`;

// cert-manager's resource types and Deployments appear only once k3s's Helm controller has
// installed the chart, so `kubectl wait` would fail at first with "not found".
async function waitUntilExistsOrExit(resource: string[]): Promise<void> {
  for (let waitedSeconds = 0; waitedSeconds < WAIT_SECONDS; waitedSeconds += 5) {
    if ((await kubectl(["get", ...resource]).nothrow().quiet()).exitCode === 0) return;
    await Bun.sleep(5_000);
  }
  console.error(`${resource.join(" ")} didn't appear within ${WAIT_SECONDS} s.`);
  process.exit(1);
}

await kubectl(["apply", "-k", join(DEPLOY_DIR, "platform")]);
await kubectl(["apply", "-k", join(DEPLOY_DIR, "platform", "cloud")]);
console.log("Waiting for cert-manager to be installed...");
await waitUntilExistsOrExit(["crd", "clusterissuers.cert-manager.io"]);
await kubectl(["wait", "--for=condition=Established", "crd/clusterissuers.cert-manager.io", `--timeout=${WAIT_SECONDS}s`]);
await waitUntilExistsOrExit(["deployment", "cert-manager-webhook", "-n", "cert-manager"]);
await kubectl(["rollout", "status", "deployment/cert-manager-webhook", "-n", "cert-manager", `--timeout=${WAIT_SECONDS}s`]);
await kubectl(["apply", "-k", join(DEPLOY_DIR, "platform", "cloud", "issuers")]);
await kubectl(["apply", "-k", join(DEPLOY_DIR, "overlays", "cloud")]);
console.log(`Applied. The certificate's state: kubectl --kubeconfig ${VM_KUBECONFIG_PATH} --context ${VM_CONTEXT} get certificate -n exhibition`);

// A quick check of the running local cluster's way in (Gateway doc §4): the exhibition answers
// under its path and the landing page at the root (D133), made-up X-Forwarded-For entries don't get around the
// per-address limits, and a pod other than Traefik can't reach the web pods.
// Run with `bun run check:gateway` while the cluster runs.
import { $ } from "bun";

// The local Gateway, on the same cluster as KUBE_CONTEXT, since the checks compare the two.
const GATEWAY_URL = "http://localhost:8080";
// The Gateway strips this path before the web server sees a request (D133).
const EXHIBITION_URL = `${GATEWAY_URL}/explorer-and-pretender`;
const NAMESPACE = "exhibition";
// Always the local cluster, whatever kubectl's current context is, so the check never runs against the VM.
const KUBE_CONTEXT = "k3d-exhibition";

async function kubectlJsonPath(resource: string, jsonPath: string): Promise<string> {
  return (await $`kubectl --context ${KUBE_CONTEXT} -n ${NAMESPACE} get ${resource} -o jsonpath=${jsonPath}`.text()).trim();
}

async function checkSettingsAnswer(): Promise<string | undefined> {
  const response = await fetch(`${EXHIBITION_URL}/settings`);
  if (response.status === 429) return "refused as too many requests: a run in the last window used up the limit, so wait for it to pass";
  return response.status === 200 ? undefined : `GET /explorer-and-pretender/settings answered ${response.status}`;
}

// Without the slash, the page's relative addresses would resolve at the domain's root.
async function checkPathWithoutSlashRedirects(): Promise<string | undefined> {
  const response = await fetch(EXHIBITION_URL, { redirect: "manual" });
  const location = response.headers.get("location") ?? "";
  return response.status === 301 && new URL(location, GATEWAY_URL).pathname === "/explorer-and-pretender/"
    ? undefined
    : `GET /explorer-and-pretender answered ${response.status}, location "${location}"`;
}

async function checkLandingPageAtRoot(): Promise<string | undefined> {
  const response = await fetch(`${GATEWAY_URL}/`);
  const text = await response.text();
  if (response.status !== 200) return `GET / answered ${response.status}`;
  return text.includes('href="/explorer-and-pretender/"') ? undefined : "GET / answered, but without a link to /explorer-and-pretender/";
}

// The web server's own paths reach it only under the exhibition's path.
async function checkWebServerNotAtRoot(): Promise<string | undefined> {
  const response = await fetch(`${GATEWAY_URL}/settings`);
  return response.status === 404 ? undefined : `GET /settings at the root answered ${response.status}, not 404`;
}

// Each web pod counts on its own, so more than every pod's limit together is sent at once,
// each with its own made-up visitor address. If the made-up addresses counted, none would be refused.
async function checkMadeUpAddressesAreRefused(): Promise<string | undefined> {
  const configMapName = (await kubectlJsonPath("deployment/web", "{.spec.template.spec.containers[0].envFrom[*].configMapRef.name}"))
    .split(" ")
    .find((name) => name.startsWith("web-config-"));
  const requestsPerWindow = Number(await kubectlJsonPath(`configmap/${configMapName}`, "{.data.CLIENT_MAX_REQUESTS_PER_WINDOW}"));
  const replicas = Number(await kubectlJsonPath("deployment/web", "{.spec.replicas}"));
  if (!(requestsPerWindow > 0 && replicas > 0)) return `couldn't read the limit (${requestsPerWindow}) or the replica count (${replicas}) from the cluster`;
  const requestCount = (replicas + 1) * requestsPerWindow;
  const statuses = await Promise.all(
    Array.from({ length: requestCount }, (_, index) =>
      fetch(`${EXHIBITION_URL}/settings`, { headers: { "X-Forwarded-For": `203.0.113.${index % 250}, 198.51.${index % 250}.1` } }).then((response) => response.status),
    ),
  );
  const refusedCount = statuses.filter((status) => status === 429).length;
  return refusedCount > 0 ? undefined : `${requestCount} requests with made-up addresses, none refused: the made-up addresses were counted`;
}

async function checkOtherPodsCantConnect(): Promise<string | undefined> {
  const result =
    await $`kubectl --context ${KUBE_CONTEXT} -n ${NAMESPACE} run gateway-check-probe --rm -i --restart=Never --image=busybox:1.37 -- wget -q -T 3 -O /dev/null http://web:3000/livez`
      .nothrow()
      .quiet();
  if (result.exitCode === 0) return "a pod other than Traefik could connect to web:3000";
  // Only wget's own failure to connect shows the policy at work (k3s's policy refuses the
  // connection); any other failure, such as an image that can't be pulled, means the probe didn't run.
  const output = `${result.stdout}${result.stderr}`;
  return /wget: (can't connect|download timed out)/.test(output) ? undefined : `the probe pod failed for another reason: ${output.trim()}`;
}

const checks: [string, () => Promise<string | undefined>][] = [
  ["settings answer under /explorer-and-pretender/", checkSettingsAnswer],
  ["/explorer-and-pretender redirects to the path with a slash", checkPathWithoutSlashRedirects],
  ["the landing page answers at the root", checkLandingPageAtRoot],
  ["the web server's paths aren't at the root", checkWebServerNotAtRoot],
  ["only Traefik may connect to the web pods", checkOtherPodsCantConnect],
  // Last, since it uses up this machine's limit for one window.
  ["made-up X-Forwarded-For entries don't count", checkMadeUpAddressesAreRefused],
];
let failedCount = 0;
for (const [name, check] of checks) {
  const failure = await check();
  if (failure) failedCount++;
  console.log(failure ? `FAIL ${name}: ${failure}` : `ok   ${name}`);
}
process.exit(failedCount === 0 ? 0 : 1);

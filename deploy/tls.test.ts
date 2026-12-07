// TLS on the VM (D124): what cert-manager, Traefik and the routes must agree on, which
// Kubernetes accepts either way and which shows only when a certificate isn't issued or a
// page doesn't load.
import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { $ } from "bun";

type Listener = {
  name: string;
  protocol: string;
  port: number;
  hostname?: string;
  tls?: { mode?: string; certificateRefs?: { name: string }[] };
};
type ParentRef = { kind?: string; name?: string; namespace?: string; sectionName?: string };
type RouteRule = {
  filters?: { type: string; requestRedirect?: { scheme?: string; hostname?: string; statusCode?: number } }[];
  backendRefs?: { name: string }[];
};
type Resource = {
  kind: string;
  metadata: { name: string; namespace?: string; annotations?: Record<string, string> };
  spec: {
    listeners?: Listener[];
    parentRefs?: ParentRef[];
    hostnames?: string[];
    rules?: RouteRule[];
    acme?: { server: string; solvers: { http01?: { gatewayHTTPRoute?: { parentRefs: ParentRef[] } } }[] };
    valuesContent?: string;
  };
};

const deployPath = (path: string) => fileURLToPath(new URL(`./${path}`, import.meta.url));
// The domain is written once, in the cloud overlay's domain.yaml.
const domainSource = Bun.YAML.parse(await Bun.file(deployPath("overlays/cloud/domain.yaml")).text()) as {
  data: { domain: string };
};
const DOMAIN = domainSource.data.domain;
// The ports inside Traefik's pod that k3s's chart exposes as 80 and 443. A Gateway
// listener must use the inside port, or Traefik refuses it.
const TRAEFIK_WEB_PORT = 8000;
const TRAEFIK_WEBSECURE_PORT = 8443;

const render = async (kustomizationDir: string) => {
  const yaml = await $`kubectl kustomize ${deployPath(kustomizationDir)}`.text();
  // One document parses to an object, several to a list.
  return [Bun.YAML.parse(yaml) as Resource | Resource[]].flat().filter(Boolean);
};

describe("the cloud overlay", async () => {
  const resources = await render("overlays/cloud");
  const issuers = await render("platform/cloud/issuers");
  const gateway = resources.find((resource) => resource.kind === "Gateway");
  const listeners = gateway?.spec.listeners ?? [];
  const routes = resources.filter((resource) => resource.kind === "HTTPRoute");
  const routesOn = (listenerName: string) =>
    routes.filter((route) => route.spec.parentRefs?.some((parent) => parent.sectionName === listenerName));
  const httpsListeners = listeners.filter((listener) => listener.protocol === "HTTPS");
  const httpListener = listeners.find((listener) => listener.protocol === "HTTP");

  test("listens on Traefik's inside ports for 80 and 443", () => {
    expect(httpListener?.port).toBe(TRAEFIK_WEB_PORT);
    expect(httpsListeners.map((listener) => listener.port)).toEqual([TRAEFIK_WEBSECURE_PORT, TRAEFIK_WEBSECURE_PORT]);
  });

  test("asks cert-manager for one certificate that covers the bare domain and www", () => {
    expect(httpsListeners.map((listener) => listener.hostname).sort()).toEqual([DOMAIN, `www.${DOMAIN}`]);
    for (const listener of httpsListeners) expect(listener.tls?.mode).toBe("Terminate");
    const secretNames = new Set(httpsListeners.flatMap((listener) => listener.tls?.certificateRefs?.map((ref) => ref.name)));
    expect(secretNames.size).toBe(1);
    const issuerName = gateway?.metadata.annotations?.["cert-manager.io/cluster-issuer"];
    expect(issuers.some((issuer) => issuer.metadata.name === issuerName)).toBe(true);
  });

  test("asks for a certificate browsers trust: Let's Encrypt's production service", () => {
    expect(gateway?.metadata.annotations?.["cert-manager.io/cluster-issuer"]).toBe("letsencrypt-production");
  });

  test("the domain is written in one file of the overlay", async () => {
    const files = (await readdir(deployPath("overlays/cloud"))).filter((name) => name.endsWith(".yaml"));
    const filesNamingTheDomain = [];
    for (const name of files) {
      if ((await Bun.file(deployPath(`overlays/cloud/${name}`)).text()).includes(DOMAIN)) filesNamingTheDomain.push(name);
    }
    expect(filesNamingTheDomain).toEqual(["domain.yaml"]);
    expect(resources.some((resource) => resource.metadata.name === "site-domain")).toBe(false);
  });

  test("serves the site only over HTTPS on the bare domain", () => {
    const bareListener = httpsListeners.find((listener) => listener.hostname === DOMAIN);
    const webRoutes = routes.filter((route) => route.spec.rules?.some((rule) => rule.backendRefs?.some((ref) => ref.name === "web")));
    expect(webRoutes.flatMap((route) => route.spec.parentRefs?.map((parent) => parent.sectionName))).toEqual([bareListener?.name]);
  });

  test("redirects plain HTTP to HTTPS for both names, permanently", () => {
    const httpRoutes = routesOn(httpListener?.name ?? "");
    expect(httpRoutes).toHaveLength(1);
    // The same hostnames as cert-manager's check, so its exact path wins over this redirect.
    expect(httpRoutes[0]?.spec.hostnames?.sort()).toEqual([DOMAIN, `www.${DOMAIN}`]);
    expect(httpRoutes[0]?.spec.rules?.[0]?.filters?.[0]).toEqual({
      type: "RequestRedirect",
      requestRedirect: { scheme: "https", statusCode: 301 },
    });
  });

  test("redirects www to the bare domain, permanently", () => {
    const wwwListener = httpsListeners.find((listener) => listener.hostname === `www.${DOMAIN}`);
    const wwwRoutes = routesOn(wwwListener?.name ?? "");
    expect(wwwRoutes).toHaveLength(1);
    expect(wwwRoutes[0]?.spec.rules?.[0]?.filters?.[0]).toEqual({
      type: "RequestRedirect",
      requestRedirect: { hostname: DOMAIN, statusCode: 301 },
    });
  });

  test("lets cert-manager's check in through the plain HTTP listener", () => {
    for (const issuer of issuers) {
      const solverParents = issuer.spec.acme?.solvers.flatMap((solver) => solver.http01?.gatewayHTTPRoute?.parentRefs ?? []);
      expect(solverParents).toEqual([
        { kind: "Gateway", name: gateway?.metadata.name, namespace: gateway?.metadata.namespace, sectionName: httpListener?.name },
      ]);
    }
  });
});

test("locally the site is served over plain HTTP, with no certificate", async () => {
  const resources = await render("overlays/local");
  const gateway = resources.find((resource) => resource.kind === "Gateway");
  expect(gateway?.spec.listeners?.map((listener) => listener.protocol)).toEqual(["HTTP"]);
  expect(gateway?.metadata.annotations?.["cert-manager.io/cluster-issuer"]).toBeUndefined();
});

test("cert-manager comes from its recommended OCI chart, installs its own resource types and watches Gateways", async () => {
  const helmChart = (await render("platform/cloud")).find(
    (resource) => resource.kind === "HelmChart" && resource.metadata.name === "cert-manager",
  ) as Resource & { spec: { chart?: string; repo?: string } };
  expect(helmChart.spec.chart).toBe("oci://quay.io/jetstack/charts/cert-manager");
  expect(helmChart.spec.repo).toBeUndefined();
  const values = Bun.YAML.parse(helmChart?.spec.valuesContent ?? "") as {
    crds?: { enabled?: boolean };
    config?: { gatewayAPI?: { enabled?: boolean } };
  };
  expect(values.crds?.enabled).toBe(true);
  expect(values.config?.gatewayAPI?.enabled).toBe(true);
});

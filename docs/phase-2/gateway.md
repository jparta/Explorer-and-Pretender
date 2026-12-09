# Gateway

How visitors' requests reach the web server in Phase 2: through k3s's bundled Traefik, which implements the Gateway API. The Gateway API is Kubernetes' standard set of objects for routing traffic from outside the cluster to Services: a *Gateway* is an entry point with its listeners, and an *HTTPRoute* says which requests go to which Service. *Traefik* is the reverse proxy k3s installs by default: the program that receives the requests and passes them on. The project's own terms are in the [glossary](../glossary.md).

| Decision | What it says |
|---|---|
| D5 | The Gateway API, implemented by k3s's bundled Traefik |
| D110 | Traefik keeps the visitor's address; the web server trusts `X-Forwarded-For` only from Traefik |
| D112 | `localhost:8080` locally; trust the pod range and take the last entry; only Traefik may connect to web |
| D114 | IPv4 only for now |
| D124 | TLS on the VM from Let's Encrypt through cert-manager, checked over HTTP-01; plain HTTP and `www` redirect to the bare domain |
| D133 | The exhibition under `/explorer-and-pretender/`, the Gateway stripping that path; a landing page at the root, served by nginx |

The rest of this doc is my own choices, each with its reason, for you to read through and object to.

## 1. What runs

| Object | Where | What it is for |
|---|---|---|
| HelmChartConfig `traefik` | `kube-system`, from `deploy/platform/` | Changes the values k3s installs Traefik with: switches on its Gateway API support, leaves out the chart's own default Gateway, and keeps the visitor's address ([§3](#3-the-visitors-address)) |
| GatewayClass `traefik` | cluster-wide | Created by Traefik's chart once Gateway support is on; it names Traefik as the implementation |
| Gateway `exhibition` | `exhibition`, from `deploy/base/gateway/` | One HTTP listener on Traefik's `web` entrypoint |
| HTTPRoute `web` | `exhibition`, from `deploy/base/web/` | Sends `/explorer-and-pretender/…` to the `web` Service with that path stripped, and redirects `/explorer-and-pretender` to the address with the slash ([§6](#6-the-exhibitions-path)) |
| Deployment, Service and HTTPRoute `landing` | `exhibition`, from `deploy/base/landing/` | One nginx pod serving the landing page from a ConfigMap; its route takes every path the exhibition's doesn't |
| HTTPRoute `web-development-assets` | `exhibition`, from `deploy/overlays/local/` only | Sends Bun's development addresses, `/_bun/…`, to the web server as they are ([§6](#6-the-exhibitions-path)) |

On the VM, the cloud overlay and `deploy/platform/cloud/` add TLS ([§5](#5-tls-on-the-vm)).

**Why `deploy/platform/` is its own folder:** the HelmChartConfig lives in `kube-system` and configures the cluster rather than the exhibition. The base and the overlays stay about the exhibition's own namespace. The Tiltfile applies `deploy/platform/` before the overlay.

**Why the HTTPRoute is in `deploy/base/web/`:** the route belongs to what it routes to. A later component with its own paths brings its own route.

**Why no default Gateway from the chart:** the chart can create a Gateway of its own in `kube-system`. Ours is in the exhibition's namespace, next to its routes, so a route needs no permission to attach to a Gateway in another namespace.

## 2. A request's way in

1. The visitor's request reaches the node on port 80. Locally, k3d's load balancer container maps `localhost:8080` to it (`cluster.yaml`, D112), on `127.0.0.1` only (D122), so other devices on the network can't reach it.
2. k3s's built-in load balancer (ServiceLB) passes it to Traefik's Service, and Traefik's pod receives it on its `web` entrypoint.
3. Traefik matches the Gateway's listener and the HTTPRoute, adds the address it received the request from to `X-Forwarded-For`, and sends the request to a ready web pod. Traefik connects to the pod's own address and spreads requests across the pods itself; the `web` Service only tells it which pods are ready ([Traefik: native load balancing](https://doc.traefik.io/traefik/v3.3/routing/providers/kubernetes-gateway/#native-load-balancing), off by default).

Tilt no longer forwards a port to the web pods ([D113](../decisions.md#d113--the-local-page-is-reached-only-through-the-gateway)): the page is reached only through the Gateway, so what is tried locally is what visitors get.

## 3. The visitor's address

The web server's per-address limits (D81) need each visitor's own address. Two things must hold for that:

- **Traefik must see it.** By default a Service hands incoming traffic to any node, which may forward it on and replace the source address with its own. `externalTrafficPolicy: Local` on Traefik's Service keeps the source address, at the price that only nodes running a Traefik pod accept traffic. With one node, that's every node.
- **The web server must believe only Traefik.** Every request reaches a web pod from Traefik's pod, so the web server takes the address from `X-Forwarded-For`, but only when the request comes from the pod range in `TRUSTED_PROXY_CIDR`. It takes the header's *last* entry: Traefik adds that one itself, while anything before it came from the visitor and can be made up. From anywhere else the header is ignored and the connection's own address counts. The code is `apps/web/server/client-address.ts`.

**Why the pod range, not Traefik's pod address:** a pod's address changes when it's recreated. The NetworkPolicy closes the gap: only Traefik's pods may connect to the web pods (D112), so within the pod range only Traefik can reach the web server at all. Without that policy, any pod in the cluster could claim to be the proxy and choose the address the limits count.

**Traefik sees the visitor's address on the VM, not locally.** Locally, k3d's own load balancer container stands in front, so every request reaches Traefik from that container; the check in [§4](#4-checking-it) shows only that made-up headers don't count. k3s's docs add a condition: source addresses are kept only if no node sets `node-external-ip` ([k3s: Service Load Balancer](https://docs.k3s.io/networking/networking-services)), so the VM's k3s install leaves that setting out. Checked on the VM on 2026-12-08: with the author's machine's address over its limit, the page still loaded on a phone on mobile data.

**IPv6 visitors count per /64 block:** an IPv6 visitor usually holds a whole block of addresses (a /64) and could switch between them to get around the limits, so the limits count each /64 block as one client, and each IPv4 address on its own. For now the site is IPv4 only ([D114](../decisions.md#d114--the-site-is-ipv4-only-for-now)), so this matters only once k3s runs dual-stack, which can only be set when the cluster is first created.

**The trusted range must equal k3s's pod range:** `TRUSTED_PROXY_CIDR` must be k3s's IPv4 pod range (`--cluster-cidr`, `10.42.0.0/16` unless set otherwise). If they differ, Traefik's address falls outside the trusted range and every visitor counts as Traefik's one address.

**Consequence:** if another proxy is ever put in front of Traefik, such as a CDN, the last entry is that proxy's address and every visitor shares the limits again. Traefik would then need to be told to trust that proxy's header.

## 4. Checking it

`bun run check:gateway` checks the running local cluster's way in. It always uses the `k3d-exhibition` context, whatever kubectl's current one is, so it never runs against the VM. It checks, in this order:

- `http://localhost:8080/explorer-and-pretender/settings` answers through Traefik.
- `/explorer-and-pretender` redirects (301) to `/explorer-and-pretender/`.
- The landing page answers at `/`, with a link to the exhibition.
- `/settings` at the root doesn't reach the web server (404 from the landing page's nginx).
- A throwaway pod in the `exhibition` namespace can't connect to `web:3000`.
- Made-up `X-Forwarded-For` entries don't get around the limits: it reads the per-window limit and the web replica count from the cluster and sends (replicas + 1) × the limit requests at once, each with its own made-up entries. If the made-up entries counted, none would be refused; some are, so the limits count Traefik's entry.

The last check uses up this machine's limit for one window, so a second run right after it fails its first check until the window has passed.

The script doesn't look at the Gateway's status. If the settings don't answer, `kubectl get gateway,httproute -n exhibition` shows whether the Gateway is `Programmed` and the HTTPRoute `Accepted` with its references resolved.

## 5. TLS on the VM

On the VM the site is served over HTTPS at the bare domain, with a certificate from Let's Encrypt, a free certificate authority, that cert-manager, a controller running in the cluster, gets and renews. Let's Encrypt checks that we control the domain over HTTP-01: it fetches a token from the site over plain HTTP before it issues the certificate ([D124](../decisions.md#d124--tls-from-lets-encrypt-through-cert-manager)). Locally nothing changes: plain HTTP on `localhost:8080`, no certificate.

| Object | Where | What it is for |
|---|---|---|
| HelmChart `cert-manager` | `kube-system`, from `deploy/platform/cloud/` | k3s's Helm controller installs cert-manager into its own namespace from the OCI chart cert-manager recommends, with its resource types and with Gateway support switched on |
| ClusterIssuers `letsencrypt-staging`, `letsencrypt-production` | cluster-wide, from `deploy/platform/cloud/issuers/` | Let's Encrypt's two services; each answers the domain check through the Gateway's `http` listener |
| Gateway `exhibition`, patched | `exhibition`, from `deploy/overlays/cloud/` | Adds the `https` and `https-www` listeners, one per name, both naming the Secret `site-certificate`; the annotation says which issuer to ask |
| HTTPRoute `web`, patched | the same | Attaches only to the `https` listener |
| HTTPRoutes `http-to-https`, `www-to-bare-domain` | the same | Permanent (301) redirects: plain HTTP to HTTPS, and `www` to the bare domain |

**How the certificate is made:** cert-manager watches Gateways with its annotation. For the listeners that name the same Secret, it asks for one certificate covering all their hostnames, here the bare domain and `www`. Let's Encrypt then fetches a file at `/.well-known/acme-challenge/<token>` over plain HTTP on each name; cert-manager serves it with a short-lived HTTPRoute of its own on the `http` listener, with an exact path. Once issued, the certificate is stored in `site-certificate` and renewed about a month before it expires.

**Why the check gets through the redirect:** the Gateway API ranks routes for the same hostname by how specific their match is, and an exact path beats a match of every path ([Gateway API spec: HTTPRouteRule](https://gateway-api.sigs.k8s.io/reference/api-spec/main/spec/)). That ranking applies between routes whose hostnames match, so `http-to-https` names both hostnames, as cert-manager's route does. A redirect with no hostnames would leave the ranking between the two routes up to Traefik. Seen working on the VM: the first certificate was issued with the redirect in place.

**Listener ports:** a Gateway listener must use a port Traefik's pod listens on, not the port visitors use: 8000 for `web` (port 80 outside) and 8443 for `websecure` (443). The VM's Traefik runs with those two entrypoints.

**Staging first:** the annotation named `letsencrypt-staging` until a staging certificate had been issued (on 2026-12-07, in under a minute). Staging's certificates aren't trusted by browsers, but a mistake there doesn't count against production's weekly limit. It now names `letsencrypt-production`; changing the annotation makes cert-manager replace the certificate. Use staging again when trying a change to how the certificate is made.

**The OCI chart:** k3s's docs list only a chart repository or an HTTPS address to a chart archive, not `oci://`. Its Helm controller hands the address to `helm`, which reads OCI charts; tried on the local cluster before using it.

**When the certificate isn't Ready,** follow it down the chain cert-manager builds, with the VM's kubeconfig (`--kubeconfig ~/.kube/exhibition-vm.yaml --context exhibition-vm`) and `-n exhibition`:

1. `kubectl get certificate,certificaterequest,order,challenge`: which step is stuck. A Challenge exists only while Let's Encrypt is checking the domain; it's gone once the Order is `valid`.
2. `kubectl describe certificate site-certificate` shows `Renewal Time` and the latest events; `kubectl describe challenge <name>` gives Let's Encrypt's reason when the domain check fails, such as an unreachable `/.well-known/acme-challenge/` address.
3. `kubectl logs -n cert-manager deploy/cert-manager` for anything the objects don't say.

**Applying it:** `bun run vm:apply-kubernetes-objects` (`deploy/scripts/apply-kubernetes-objects-to-vm.ts`) applies, with the VM's own kubeconfig and context, `deploy/platform/`, then `deploy/platform/cloud/`, waits until cert-manager's resource types exist and its webhook answers, then applies the issuers and the cloud overlay. The issuers can't come in the same step: Kubernetes refuses a ClusterIssuer until cert-manager has installed the type.

**Checking it:** `kubectl get certificate -n exhibition` shows `READY True` once issued. If it stays `False`, `kubectl describe challenge -n exhibition` says what Let's Encrypt saw. `curl -I http://<domain>` should answer 301 to `https://`, and `curl -I https://www.<domain>` 301 to the bare domain.

**The domain** is written once in the overlay, in `deploy/overlays/cloud/domain.yaml`; the overlay's `replacements` copy it into the listeners and the redirect routes, which hold a placeholder until then. Kustomize leaves that ConfigMap out of what it outputs, since it's marked `local-config`.

**Consequences:** DNS takes the domain from `terraform.tfvars`, so a new domain means changing it there and in `domain.yaml`. Port 80 must stay open to everyone, for the renewals.

## 6. The exhibition's path

The exhibition is at `/explorer-and-pretender/`, and the domain's root shows a landing page ([D133](../decisions.md#d133--the-exhibition-is-served-under-explorer-and-pretender-with-a-landing-page-at-the-domains-root)). Locally the same: `http://localhost:8080/explorer-and-pretender/`.

**The Gateway strips the path.** The `web` route's `URLRewrite` filter replaces the matched prefix with `/`, so `/explorer-and-pretender/events` reaches the web server as `/events`. The web server and its tests don't know where they're mounted; its logs show the stripped path.

**The page's addresses are relative.** An address with a leading `/` counts from the domain's root, whatever page asks for it, so the page asks for `events`, `settings` and `presence`, which resolve under its own path. The built page's script and styles are relative too: the Dockerfile builds with `--public-path=./`. That's also why the address without the slash redirects: relative addresses resolve against the last `/`, and `/explorer-and-pretender` would put them at the root.

**Locally, Bun's development server** serves the script, the styles and its hot reload at absolute `/_bun/…` addresses, which `--public-path` doesn't change. The local overlay's `web-development-assets` route sends those to the web server unchanged. The VM runs the built page, so it has no such route.

**Which route wins:** the Gateway API picks the most specific match across routes: an exact path beats a prefix, and a longer prefix beats a shorter one. So `/explorer-and-pretender` (exact) redirects, `/explorer-and-pretender/…` goes to the web server, and everything else, the landing route's match of every path, goes to nginx. A prefix matches whole path segments, so `/explorer-and-pretender-x` goes to the landing page ([Gateway API: HTTPRouteMatch](https://gateway-api.sigs.k8s.io/reference/spec/#httppathmatch)).

**The landing page** is `deploy/base/landing/index.html`, put into a ConfigMap by kustomize and served by `nginxinc/nginx-unprivileged`, which runs as a non-root user on port 8080. No image of our own: a change to the page is an apply, not a build. The ConfigMap's name carries a hash of the page, so a change restarts the pod. Its NetworkPolicy lets only Traefik in and nothing out.


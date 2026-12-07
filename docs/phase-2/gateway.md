# Gateway

How visitors' requests reach the web server in Phase 2: through k3s's bundled Traefik, which implements the Gateway API. The Gateway API is Kubernetes' standard set of objects for routing traffic from outside the cluster to Services: a *Gateway* is an entry point with its listeners, and an *HTTPRoute* says which requests go to which Service. Terms are in the [glossary](../glossary.md).

| Decision | What it says |
|---|---|
| D5 | The Gateway API, implemented by k3s's bundled Traefik |
| D110 | Traefik keeps the visitor's address; the web server trusts `X-Forwarded-For` only from Traefik |
| D112 | `localhost:8080` locally; trust the pod range and take the last entry; only Traefik may connect to web |
| D114 | IPv4 only for now |

The rest of this doc is my own choices, each with its reason, for you to read through and object to.

## 1. What runs

| Object | Where | What it is for |
|---|---|---|
| HelmChartConfig `traefik` | `kube-system`, from `deploy/platform/` | Changes the values k3s installs Traefik with: switches on its Gateway API support, leaves out the chart's own default Gateway, and keeps the visitor's address ([§3](#3-the-visitors-address)) |
| GatewayClass `traefik` | cluster-wide | Created by Traefik's chart once Gateway support is on; it names Traefik as the implementation |
| Gateway `exhibition` | `exhibition`, from `deploy/base/gateway/` | One HTTP listener on Traefik's `web` entrypoint |
| HTTPRoute `web` | `exhibition`, from `deploy/base/web/` | Sends every path to the `web` Service |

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

**Not yet checked:** that Traefik really sees the visitor's address. Locally, k3d's own load balancer container stands in front, so every request reaches Traefik from that container; the check in [§4](#4-checking-it) shows only that made-up headers don't count. k3s's docs add a condition: source addresses are kept only if no node sets `node-external-ip` ([k3s: Service Load Balancer](https://docs.k3s.io/networking/networking-services)). So the VM's k3s install must leave that setting out, and round 2 checks on the VM that the web server counts a real visitor's address.

**IPv6 visitors count per /64 block:** an IPv6 visitor usually holds a whole block of addresses (a /64) and could switch between them to get around the limits, so the limits count each /64 block as one client, and each IPv4 address on its own. For now the site is IPv4 only ([D114](../decisions.md#d114--the-site-is-ipv4-only-for-now)), so this matters only once k3s runs dual-stack, which can only be set when the cluster is first created.

**The trusted range must equal k3s's pod range:** `TRUSTED_PROXY_CIDR` must be k3s's IPv4 pod range (`--cluster-cidr`, `10.42.0.0/16` unless set otherwise). If they differ, Traefik's address falls outside the trusted range and every visitor counts as Traefik's one address.

**Consequence:** if another proxy is ever put in front of Traefik, such as a CDN, the last entry is that proxy's address and every visitor shares the limits again. Traefik would then need to be told to trust that proxy's header.

## 4. Checking it

`bun run check:gateway` checks the running local cluster's way in. It always uses the `k3d-exhibition` context, whatever kubectl's current one is, so it never runs against the VM. It checks, in this order:

- `http://localhost:8080/settings` answers through Traefik.
- A throwaway pod in the `exhibition` namespace can't connect to `web:3000`.
- Made-up `X-Forwarded-For` entries don't get around the limits: it reads the per-window limit and the web replica count from the cluster and sends (replicas + 1) × the limit requests at once, each with its own made-up entries. If the made-up entries counted, none would be refused; some are, so the limits count Traefik's entry.

The last check uses up this machine's limit for one window, so a second run right after it fails its first check until the window has passed.

The script doesn't look at the Gateway's status. If the settings don't answer, `kubectl get gateway,httproute -n exhibition` shows whether the Gateway is `Programmed` and the HTTPRoute `Accepted` with its references resolved.

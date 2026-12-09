# The VM

How Phase 2's cloud machine is made: OpenTofu creates a DigitalOcean droplet, its address, its firewall and the domain's record, and cloud-init installs k3s on its first boot. The files are in `deploy/tofu/`. The project's own terms are in the [glossary](../glossary.md).

*OpenTofu* is a tool that creates cloud resources from files describing them, and keeps a *state* file of what it created, so that a later run changes only what differs. *cloud-init* is the program on a new VM that runs the setup given to it at creation (the droplet's *user data*), once, on the first boot. A *droplet* is DigitalOcean's name for a VM; a *reserved IP* is a public address that belongs to the account rather than to one droplet, so it can move to a rebuilt one.

| Decision | What it says |
|---|---|
| D105 | A DigitalOcean droplet, created with OpenTofu |
| D106 | OpenTofu's state is committed, encrypted |
| D108 | The author runs the deploy from their own machine |
| D109, D111 | DNS records are OpenTofu resources at DigitalOcean |
| D110 | Ubuntu LTS with automatic security updates and night reboots; a firewall opening 80 and 443, with SSH and the Kubernetes API only from the author |
| D114 | IPv4 only |
| D115 | A reserved IP |
| D116, D117, D123, D126 | The author's addresses in `terraform.tfvars`; the token (custom scopes, D126) and passphrase in `deploy/tofu/.env`, both git-ignored |
| D118 | `s-1vcpu-2gb` in `ams3` |

The rest of this doc is my own choices, each with its reason, for you to read through and object to.

## 1. What OpenTofu creates

| Resource | What it is for |
|---|---|
| `digitalocean_droplet.vm` | The VM: Ubuntu 24.04, with DigitalOcean's monitoring agent, so its console shows memory and CPU graphs (to check D118's estimate) |
| `digitalocean_reserved_ip.address` | The address the domain points to and SSH and kubectl connect to |
| `digitalocean_reserved_ip_assignment.vm` | Puts the address on the droplet |
| `digitalocean_firewall.vm` | Lets in 80 and 443 from anywhere, 22 (SSH) and 6443 (the Kubernetes API) only from the author; lets everything out |
| `digitalocean_ssh_key.author` | The author's public key, the only way to log in |
| `digitalocean_domain.site`, `digitalocean_record.site` | The domain's zone and two A records, the bare domain and `www`, pointing to the reserved IP |

**Why the address is assigned by a resource of its own:** the provider can also assign it with `droplet_id` on the reserved IP itself, but the two ways can't be mixed. Kept apart, the reserved IP doesn't depend on the droplet, so recreating the droplet moves the same address to the new one. `prevent_destroy` makes OpenTofu refuse any plan that would delete the address, since a new one would mean a new DNS record and a new kubeconfig. So `tofu destroy` fails too, until that line is removed.

**Why everything is allowed out:** the VM fetches packages and images, and the runner calls the model provider, at addresses that change. The NetworkPolicies limit what each pod may reach (D57).

## 2. The state and the secrets

The state, `deploy/tofu/terraform.tfstate`, is committed encrypted (D106): OpenTofu's own state encryption, with a key made from the passphrase (`pbkdf2`) and AES-GCM. `enforced = true` makes OpenTofu refuse to write the state or a saved plan unencrypted. Never rename the key provider or the method in `versions.tf`: OpenTofu finds them by name in the state, so renamed, it can no longer read it.

What's not in the repository:

- `deploy/tofu/.env`, from `.env.example`: `DIGITALOCEAN_TOKEN`, which the provider reads by itself, and `TF_VAR_state_passphrase`, which OpenTofu reads as the variable `state_passphrase`. OpenTofu needs at least 16 characters; D106 asks for a long random one. The token has custom scopes (D126):
  - create, read, update and delete for `droplet`, `reserved_ip`, `firewall`, `domain` and `ssh_key`;
  - the reads DigitalOcean requires for creating droplets and reserved IPs, listed on each scope's page ([DigitalOcean: Scopes for API Tokens](https://docs.digitalocean.com/reference/api/scopes/)): `regions:read`, `sizes:read`, `actions:read`, `image:read`, `snapshot:read`, `vpc:read`, `project:read`.

  DigitalOcean's docs don't name the scope for assigning a reserved IP or for DNS records; the first full apply showed that `reserved_ip:update` and the `domain` scopes cover them.
- `deploy/tofu/terraform.tfvars`, from `terraform.tfvars.example`: the domain, the author's IPv4 addresses (`admin_ipv4s`, D123), and the SSH key's path if it isn't `~/.ssh/id_ed25519.pub`.

## 3. The first boot

`cloud-init.yaml.tftpl` is the droplet's user data, with the reserved IP and k3s's version filled in by OpenTofu. It:

- writes k3s's settings to `/etc/rancher/k3s/config.yaml`, which k3s reads however it was installed: the pod range, which must equal the web server's `TRUSTED_PROXY_CIDR` ([Gateway doc §3](gateway.md#3-the-visitors-address)), and the reserved IP in the API server's certificate (`tls-san`, D115). It leaves out `node-external-ip`, which would hide visitors' addresses from Traefik. `deploy/vm.test.ts` checks all three;
- lets Ubuntu's automatic security updates reboot when an update needs it, at 03:00 UTC (D110); Ubuntu's images install security updates by themselves already;
- makes a 4 GiB swap file, a cushion for the 2 GB VM, and tells the kubelet to start anyway (`fail-swap-on=false`); pods still don't swap, by Kubernetes' default (`NoSwap`), but k3s itself and the OS can ([Kubernetes: swap memory management](https://kubernetes.io/docs/concepts/cluster-administration/swap-memory-management/));
- installs k3s with its install script from the `v1.37` channel: a rebuild gets 1.37's latest patch release, and a new minor release is a change here.

**Any change to the user data recreates the droplet,** since a droplet's user data can't change once it's made. That includes a new k3s minor release. Why rebuild rather than change in place: the VM is then always what these files describe, with nothing done by hand that a rebuild would lose. So the VM is rebuilt, not changed in place: the address stays, and Valkey's data is lost (D110 accepts that). The images and Secrets then have to be put on the new VM again.

## 4. Commands

From the repository's root, in any shell:

- `bun run tofu <command>` runs OpenTofu in `deploy/tofu/` with `deploy/tofu/.env` loaded, and stops if a secret is missing from it (`deploy/scripts/tofu.ts`). So `bun run tofu init` downloads the provider and writes `.terraform.lock.hcl`, its checksums, which is committed; `bun run tofu plan` shows what would change; `bun run tofu apply` makes it so (the author runs it, D108). In PowerShell, quote an argument that starts with `-` and has a dot in it, such as `bun run tofu plan "-out=initial.tfplan"`: unquoted, PowerShell splits it at the dot.
- `bun run vm:set-up-kubectl`, once k3s has started, a minute or two after the droplet: it fetches k3s's kubeconfig over SSH, with the private key next to `ssh_public_key_path`, points it at the reserved IP, names its context `exhibition-vm`, writes it to `~/.kube/exhibition-vm.yaml`, a file of its own so that kubectl and Tilt never reach the VM by accident, and runs `kubectl get nodes` with it (`deploy/scripts/set-up-kubectl-for-vm.ts`). The first SSH connection trusts the VM's host key; after a rebuild the key changes and SSH refuses until the old one is removed with `ssh-keygen -R <reserved IP>`.
- `bun run vm:build-images` builds the web and runner images, without pushing them. A subagent then checks what would become public (D129) and records the result in `.review/publish-check.json` (D132).
- `bun run vm:push-images` refuses unless that record says the images of the current commit passed. It pushes them to GHCR and writes their tag into the cloud overlay ([§6](#6-the-images)). Then commit the overlay and apply.
- `bun run vm:apply-kubernetes-objects` applies everything the VM's cluster runs: the Kubernetes objects in `deploy/platform/`, `deploy/platform/cloud/` and `deploy/overlays/cloud/`, in order, with its own kubeconfig and context ([Gateway doc §5](gateway.md#5-tls-on-the-vm)). The author runs it (D108).
- `bun run vm:create-secrets`, after the first apply, creates the Secrets the pods wait for ([§7](#7-the-secrets)). Run it again after a new OpenRouter key.
- **Working from a new network,** such as a phone's hotspot: add its address to `admin_ipv4s`, run `bun run tofu apply` and commit the state file. Only the firewall changes, in place, in seconds; remove addresses you no longer use the same way. A hotspot's address often changes with each connection.
- `bun run check:tofu` runs OpenTofu's own tests, in `deploy/tofu/tests/`, against a mocked provider, so nothing is created and no secrets are needed; it's part of `check:all` and needs `tofu init` to have run once.

To use kubectl on the VM in a PowerShell window: `$env:KUBECONFIG = "$HOME\.kube\exhibition-vm.yaml"`. A new window is back on the local cluster.

## 5. After the first apply

- **The node is `Ready`:** `kubectl get nodes`.
- **The memory:** `ssh root@<ip> free -m`, and the droplet's graphs. D118 estimates 1.4–1.5 GB in use once everything runs; less than about 200 MB available calls for the resize up.
- **A visitor's own address** reaches the web server, from two networks, once the exhibition runs there ([Gateway doc §3](gateway.md#3-the-visitors-address)).

## 6. The images

The VM runs the web and runner images from GHCR, GitHub's container registry (D107), at `ghcr.io/jparta/explorer-and-pretender/web` and `.../runner`. They're public, so the VM pulls them without a token (D125). Building and pushing are two commands, `build-images.ts` and `push-images.ts` in `deploy/scripts/`, so that between them a subagent checks what is about to become public (D129): the commits since the tag the overlay names, and the built images' environment, build history and files. Together they:

- refuses to run with uncommitted changes, since the tag would claim code that isn't in the image;
- refuses to push unless the check's record, `.review/publish-check.json`, says the images of that commit passed (D132);
- tags both images with the commit's short hash;
- builds them from the commit's own files, from `git archive`, rather than from the working folder, so a git-ignored file (a local script, a key) can never end up in a public image;
- builds for `linux/amd64`, the droplet's processor, whatever the build machine is;
- labels each with the repository's address, which links the package to the repository on GitHub;
- writes the tag into `deploy/overlays/cloud/kustomization.yaml`'s `images:`, which replaces the base's local image names.

**Why the tag is written into the overlay:** the repository then says which images the VM runs, and an apply never needs to work out a tag. The cost is a small commit after each build, made by the author, and a check of that commit before the git push, since the `pre-push` hook wants a check of the exact commit pushed (D132).

**Before the first push:** log in to GHCR with a token that has `write:packages` (`docker login ghcr.io`). After it, make each of the two packages public, once, on GitHub: new packages start private, and the VM can't pull a private one.

## 7. The Secrets

The pods need two Secrets that aren't in the repository: `llm-api`, the runner's OpenRouter key, and `valkey-passwords`, a password for each Valkey user. `bun run vm:create-secrets` (`deploy/scripts/create-secrets-on-vm.ts`) makes them with the VM's kubeconfig (D130):

- **The key** comes from `deploy/.env.vm`, one line `LLM_API_KEY=<key>` (quotes around the key are left out), on the author's machine. The file is git-ignored, as is every file ending in `.env`. It's the VM's own key (D127), not the local one.
- **Valkey's passwords** are generated, 32 random bytes each, written as hex, and go straight into the Secret, never into a file. They're made only when the Secret doesn't exist, so running the command again keeps them. A rebuilt VM gets new ones; its Valkey data is lost anyway.
- **A new key:** put it in `deploy/.env.vm` and run the command again. The Secret is replaced and the runner restarted, so it reads the new key; an unchanged key changes nothing.
- The Secrets go to kubectl on its standard input, so no key or password appears in a command line, where other programs on the machine could see it.

It needs the `exhibition` namespace, which the apply creates, and stops if the cluster can't be reached rather than taking that as "missing". It was tried on a throwaway local cluster on 2026-12-08: first run, a run with the same key, and one with a new key.


## 8. Deploying, step by step

The sections above say what each command does; this is the order to run them in. Each step is a command from [§4](#4-commands), run from the repository's root.

**From nothing,** or after a rebuild:

1. Once per clone: `bun install`, then `bun run setup`, which turns on the `pre-push` hook (D132).
2. Fill in `deploy/tofu/.env` and `deploy/tofu/terraform.tfvars` ([§2](#2-the-state-and-the-secrets)).
3. `bun run tofu plan`, read the plan, then `bun run tofu apply`. Commit `deploy/tofu/terraform.tfstate` after every apply: it's encrypted, and the repository keeps it (D106).
4. A minute or two later: `bun run vm:set-up-kubectl`. It shows the node once k3s has started.
5. The images, if the overlay's tag has none yet ([§6](#6-the-images)): `bun run vm:build-images`, the check before publishing, `bun run vm:push-images`, then commit the overlay.
6. `bun run vm:apply-kubernetes-objects`.
7. Fill in `deploy/.env.vm`, then `bun run vm:create-secrets` ([§7](#7-the-secrets)).
8. The checks after the first apply ([§5](#5-after-the-first-apply)).

**A new version of the web server or the runner:**

1. Commit the change.
2. `bun run vm:build-images`, the check before publishing, then `bun run vm:push-images`.
3. Commit the overlay's new tag, then `bun run vm:apply-kubernetes-objects`.

**A change to the Kubernetes objects only,** such as a limit or a route: commit it, then `bun run vm:apply-kubernetes-objects`.

**A new OpenRouter key:** put it in `deploy/.env.vm`, then `bun run vm:create-secrets`.

**A change to the VM itself,** in `deploy/tofu/`: `bun run tofu plan`, then `bun run tofu apply`, then commit the state file. A change to the user data rebuilds the VM ([§3](#3-the-first-boot)): after it, go on from step 4 of "From nothing"; the images are already in GHCR.

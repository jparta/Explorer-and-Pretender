// Builds the web and runner images for the VM, pushes them to GHCR and writes their tag into
// the cloud overlay (D107, D125). The tag is the short hash of the commit they're built from,
// and the build context is that commit's files from `git archive`, not the working folder,
// so git-ignored files never reach these public images. It still refuses a working tree with
// uncommitted changes, which wouldn't be in the image, to avoid a surprise. Run with `bun run vm:build-and-push-images`, after `docker login ghcr.io`.
import { join } from "node:path";
import { $ } from "bun";

export const REGISTRY_REPOSITORY = "ghcr.io/jparta/explorer-and-pretender";
// GitHub links a package to the repository named by this label, and shows it there.
const SOURCE_REPOSITORY_URL = "https://github.com/jparta/Explorer-and-Pretender";
// The droplet's processor: its k3s node reports amd64 (checked 2026-12-07 with
// kubectl get node -o jsonpath='{.items[0].status.nodeInfo.architecture}'). The build
// machine may differ.
const VM_PLATFORM = "linux/amd64";
export const IMAGES = [
  { name: "web", dockerfile: "apps/web/Dockerfile" },
  { name: "runner", dockerfile: "apps/runner/Dockerfile" },
];

const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");
const CLOUD_KUSTOMIZATION_PATH = join(REPOSITORY_ROOT, "deploy", "overlays", "cloud", "kustomization.yaml");

export function refusalForUncommittedChanges(gitStatusPorcelain: string): string | undefined {
  if (gitStatusPorcelain.trim() === "") return undefined;
  return `Commit or remove these first, so the image matches its commit's tag:\n${gitStatusPorcelain.trimEnd()}`;
}

// The overlay's `images:` entries each have one `newTag:` line; every one gets the new tag.
export function withImageTag(kustomizationYaml: string, tag: string): string {
  return kustomizationYaml.replace(/^(\s*newTag:\s*).*$/gm, `$1${tag}`);
}

if (import.meta.main) {
  const refusal = refusalForUncommittedChanges(await $`git -C ${REPOSITORY_ROOT} status --porcelain`.text());
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const tag = (await $`git -C ${REPOSITORY_ROOT} rev-parse --short HEAD`.text()).trim();
  const commitFiles = new Response(await $`git -C ${REPOSITORY_ROOT} archive --format=tar HEAD`.arrayBuffer());
  for (const image of IMAGES) {
    const reference = `${REGISTRY_REPOSITORY}/${image.name}:${tag}`;
    console.log(`Building ${reference}...`);
    // With the context on stdin, -f names a file inside it.
    await $`docker build --platform ${VM_PLATFORM} --label org.opencontainers.image.source=${SOURCE_REPOSITORY_URL} -f ${image.dockerfile} -t ${reference} - < ${commitFiles.clone()}`;
    const pushed = await $`docker push ${reference}`.nothrow();
    if (pushed.exitCode !== 0) {
      console.error(`Pushing ${reference} failed. If it says "denied" or "unauthorized", log in first: docker login ghcr.io`);
      process.exit(1);
    }
  }
  await Bun.write(CLOUD_KUSTOMIZATION_PATH, withImageTag(await Bun.file(CLOUD_KUSTOMIZATION_PATH).text(), tag));
  console.log(
    `Pushed with tag ${tag}, and wrote it into deploy/overlays/cloud/kustomization.yaml.\nCommit that file, then: bun run vm:apply-kubernetes-objects`,
  );
}

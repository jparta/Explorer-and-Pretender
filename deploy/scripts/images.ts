// The VM's images (D107, D125): web and runner, tagged with the short hash of the commit
// they're built from, and named in the cloud overlay, so the repository says what the VM
// runs. Building and pushing are two commands, so that between them a subagent checks what
// is about to become public (D129): build-images.ts, then push-images.ts.
import { join } from "node:path";
import { $ } from "bun";

export const REGISTRY_REPOSITORY = "ghcr.io/jparta/explorer-and-pretender";
export const IMAGES = [
  { name: "web", dockerfile: "apps/web/Dockerfile" },
  { name: "runner", dockerfile: "apps/runner/Dockerfile" },
];

export const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");
export const CLOUD_KUSTOMIZATION_PATH = join(REPOSITORY_ROOT, "deploy", "overlays", "cloud", "kustomization.yaml");

export const imageReference = (name: string, tag: string) => `${REGISTRY_REPOSITORY}/${name}:${tag}`;

export function refusalForUncommittedChanges(gitStatusPorcelain: string): string | undefined {
  if (gitStatusPorcelain.trim() === "") return undefined;
  return `Commit or remove these first, so the image matches its commit's tag:\n${gitStatusPorcelain.trimEnd()}`;
}

// The overlay's `images:` entries each have one `newTag:` line; every one gets the new tag.
export function withImageTag(kustomizationYaml: string, tag: string): string {
  return kustomizationYaml.replace(/^(\s*newTag:\s*).*$/gm, `$1${tag}`);
}

// The tag of the images last published: the one the overlay names.
export function publishedImageTag(kustomizationYaml: string): string | undefined {
  return kustomizationYaml.match(/^\s*newTag:\s*(\S+)\s*$/m)?.[1];
}

// Exits with the reason if the working tree has uncommitted changes; otherwise returns the
// tag for HEAD.
export async function headTagUnlessUncommittedChanges(): Promise<string> {
  const refusal = refusalForUncommittedChanges(await $`git -C ${REPOSITORY_ROOT} status --porcelain`.text());
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  return (await $`git -C ${REPOSITORY_ROOT} rev-parse --short HEAD`.text()).trim();
}

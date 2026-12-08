// The VM's images (D107, D125): built from a clean commit, tagged with its hash, and named
// in the cloud overlay, so the repository says what the VM runs.
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { $ } from "bun";
import {
  IMAGES,
  publishedImageTag,
  REGISTRY_REPOSITORY,
  refusalForUncommittedChanges,
  withImageTag,
} from "./scripts/images.ts";

type Resource = {
  kind: string;
  metadata: { name: string };
  spec: { template?: { spec: { containers: { name: string; image: string }[] } } };
};
const deployPath = (path: string) => fileURLToPath(new URL(`./${path}`, import.meta.url));
const parseAll = (yaml: string) => [Bun.YAML.parse(yaml) as Resource | Resource[]].flat().filter(Boolean);
const imagesIn = (resources: Resource[]) =>
  Object.fromEntries(
    resources
      .filter((resource) => IMAGES.some((image) => image.name === resource.metadata.name))
      .flatMap((resource) => resource.spec.template?.spec.containers.map((container) => [resource.metadata.name, container.image]) ?? []),
  );
const cloudKustomizationPath = deployPath("overlays/cloud/kustomization.yaml");

describe("the cloud overlay's images", async () => {
  const images = imagesIn(parseAll(await $`kubectl kustomize ${deployPath("overlays/cloud")}`.text()));

  test("come from the registry, web and runner with the same tag", () => {
    expect(Object.keys(images).sort()).toEqual(["runner", "web"]);
    const tags = new Set<string>();
    for (const [name, image] of Object.entries(images)) {
      const [repository, tag] = image.split(":");
      expect(repository).toBe(`${REGISTRY_REPOSITORY}/${name}`);
      tags.add(tag ?? "");
    }
    expect(tags.size).toBe(1);
  });
});

test("a new tag replaces both images' tags in the cloud overlay, and nothing else", async () => {
  const before = await Bun.file(cloudKustomizationPath).text();
  const after = withImageTag(before, "0123abc");
  const changedLines = after.split("\n").filter((line, index) => line !== before.split("\n")[index]);
  expect(changedLines.length).toBeLessThanOrEqual(IMAGES.length);
  for (const line of changedLines) expect(line.trim()).toBe("newTag: 0123abc");
  expect(after.split("\n")).toHaveLength(before.split("\n").length);
  expect(after.match(/newTag: 0123abc/g)).toHaveLength(IMAGES.length);
});

test("images aren't built from a working tree with uncommitted changes", () => {
  expect(refusalForUncommittedChanges("")).toBeUndefined();
  const refusal = refusalForUncommittedChanges(" M apps/web/server/main.ts\n?? notes.txt\n");
  expect(refusal).toContain("apps/web/server/main.ts");
  expect(refusal).toContain("notes.txt");
});

// D129: the check before an image push covers the commits since the images last published,
// whose commit the overlay names.
test("the images last published are the ones the cloud overlay names", async () => {
  const overlay = await Bun.file(cloudKustomizationPath).text();
  expect(publishedImageTag(withImageTag(overlay, "0123abc"))).toBe("0123abc");
  expect(publishedImageTag("resources:\n  - ../../base\n")).toBeUndefined();
});

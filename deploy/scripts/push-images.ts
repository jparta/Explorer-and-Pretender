// Pushes the web and runner images built from HEAD to GHCR, and writes their tag into the
// cloud overlay. Run with `bun run vm:push-images`, after `bun run vm:build-images` and the
// check of what would become public (D129), and after `docker login ghcr.io`.
import { $ } from "bun";
import {
  CLOUD_KUSTOMIZATION_PATH,
  headTagUnlessUncommittedChanges,
  IMAGES,
  imageReference,
  withImageTag,
} from "./images.ts";

const tag = await headTagUnlessUncommittedChanges();
for (const image of IMAGES) {
  const reference = imageReference(image.name, tag);
  const pushed = await $`docker push ${reference}`.nothrow();
  if (pushed.exitCode !== 0) {
    console.error(
      `Pushing ${reference} failed. If the image doesn't exist, build it first: bun run vm:build-images. If it says "denied" or "unauthorized", log in: docker login ghcr.io`,
    );
    process.exit(1);
  }
}
await Bun.write(CLOUD_KUSTOMIZATION_PATH, withImageTag(await Bun.file(CLOUD_KUSTOMIZATION_PATH).text(), tag));
console.log(
  `Pushed with tag ${tag}, and wrote it into deploy/overlays/cloud/kustomization.yaml.\nCommit that file, then: bun run vm:apply-kubernetes-objects`,
);

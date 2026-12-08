// Builds the web and runner images for the VM from HEAD, without pushing them. The build
// context is the commit's files from `git archive`, not the working folder, so git-ignored
// files never reach these public images; it still refuses uncommitted changes, which wouldn't
// be in the image, to avoid a surprise. Then a subagent checks what would become public
// (D129), and `bun run vm:push-images` pushes. Run with `bun run vm:build-images`.
import { $ } from "bun";
import {
  CLOUD_KUSTOMIZATION_PATH,
  headTagUnlessUncommittedChanges,
  IMAGES,
  imageReference,
  publishedImageTag,
  REPOSITORY_ROOT,
} from "./images.ts";

// GitHub links a package to the repository named by this label, and shows it there.
const SOURCE_REPOSITORY_URL = "https://github.com/jparta/Explorer-and-Pretender";
// The droplet's processor: its k3s node reports amd64 (checked 2026-12-07 with
// kubectl get node -o jsonpath='{.items[0].status.nodeInfo.architecture}'). The build
// machine may differ.
const VM_PLATFORM = "linux/amd64";

const tag = await headTagUnlessUncommittedChanges();
const commitFiles = new Response(await $`git -C ${REPOSITORY_ROOT} archive --format=tar HEAD`.arrayBuffer());
for (const image of IMAGES) {
  const reference = imageReference(image.name, tag);
  console.log(`Building ${reference}...`);
  // With the context on stdin, -f names a file inside it.
  await $`docker build --platform ${VM_PLATFORM} --label org.opencontainers.image.source=${SOURCE_REPOSITORY_URL} -f ${image.dockerfile} -t ${reference} - < ${commitFiles.clone()}`;
}
const lastPublished = publishedImageTag(await Bun.file(CLOUD_KUSTOMIZATION_PATH).text());
console.log(
  `Built with tag ${tag}. Before pushing, the check (D129) covers the commits ${lastPublished}..${tag} and the built images ${IMAGES.map((image) => imageReference(image.name, tag)).join(", ")}.\nOnce it has passed: bun run vm:push-images`,
);

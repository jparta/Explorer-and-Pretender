// The runner's manifests agree with each other where Kubernetes can't check it.
import { expect, test } from "bun:test";

const repoRoot = new URL("../../../", import.meta.url);
const readYaml = async <T>(path: string) => Bun.YAML.parse(await Bun.file(new URL(path, repoRoot)).text()) as T;

test("the grace period leaves 30 s after the shutdown wait for the last endings to be written (D104)", async () => {
  const deployment = await readYaml<{ spec: { template: { spec: { terminationGracePeriodSeconds: number } } } }>(
    "deploy/base/runner/deployment.yaml",
  );
  const kustomization = await readYaml<{ configMapGenerator: { literals: string[] }[] }>("deploy/base/runner/kustomization.yaml");
  const literals = kustomization.configMapGenerator.flatMap((generator) => generator.literals);
  const waitLiteral = literals.find((literal) => literal.startsWith("SHUTDOWN_WAIT_FOR_SESSIONS_SECONDS="));
  const waitSeconds = Number(waitLiteral?.split("=")[1]);
  expect(deployment.spec.template.spec.terminationGracePeriodSeconds).toBe(waitSeconds + 30);
});

import { expect, test } from "bun:test";
import { missingDeploySecrets } from "./tofu";

test("OpenTofu doesn't run without the DigitalOcean token and the state passphrase (D117)", () => {
  expect(missingDeploySecrets({})).toEqual(["DIGITALOCEAN_TOKEN", "TF_VAR_state_passphrase"]);
  expect(missingDeploySecrets({ DIGITALOCEAN_TOKEN: "t", TF_VAR_state_passphrase: "" })).toEqual(["TF_VAR_state_passphrase"]);
  expect(missingDeploySecrets({ DIGITALOCEAN_TOKEN: "t", TF_VAR_state_passphrase: "p" })).toEqual([]);
});

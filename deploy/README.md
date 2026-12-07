# deploy

Everything that runs the exhibition on Kubernetes: the manifests (`base/` with one folder per component, `overlays/` per cluster), the cluster's own add-ons (`platform/`), the cloud VM (`tofu/`) and the scripts that check the cluster and set up the VM (`scripts/`). See [architecture §11](../docs/phase-1/architecture.md#11-kubernetes), the [Gateway doc](../docs/phase-2/gateway.md) and the [VM doc](../docs/phase-2/vm.md).

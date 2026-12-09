# deploy/tofu

The cloud VM in OpenTofu: the DigitalOcean droplet, its reserved IP, firewall and DNS records, and the cloud-init that installs k3s. Run it with `bun run tofu <command>` from the repository's root ([VM doc](../../docs/phase-2/vm.md)).

`terraform.tfstate` is committed on purpose, encrypted with a passphrase ([D106](../../docs/decisions.md#d106--opentofus-state-is-committed-to-the-repository-encrypted)).

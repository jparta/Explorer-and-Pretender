output "reserved_ip" {
  description = "The VM's address: the domain points here, and SSH and kubectl connect here."
  value       = digitalocean_reserved_ip.address.ip_address
}

# The private key next to the public one given to the VM, for SSH and bun run vm:set-up-kubectl.
output "ssh_private_key_path" {
  value = pathexpand(trimsuffix(var.ssh_public_key_path, ".pub"))
}

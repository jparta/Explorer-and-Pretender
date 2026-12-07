output "reserved_ip" {
  description = "The VM's address: the domain points here, and SSH and kubectl connect here."
  value       = digitalocean_reserved_ip.address.ip_address
}

# The VM, its address, its firewall and the domain's record (VM doc §1).

locals {
  region = "ams3" # D118
  # k3s's minor release: a rebuild gets its latest patch release (VM doc §3).
  k3s_channel = "v1.37"
}

resource "digitalocean_ssh_key" "author" {
  name       = "exhibition-author"
  public_key = file(pathexpand(var.ssh_public_key_path))
}

resource "digitalocean_droplet" "vm" {
  name       = "exhibition"
  region     = local.region
  size       = "s-1vcpu-2gb" # D118
  image      = "ubuntu-24-04-x64"
  ssh_keys   = [digitalocean_ssh_key.author.fingerprint]
  monitoring = true # memory and CPU graphs in DigitalOcean's console, to check D118's estimate
  backups    = false
  user_data = templatefile("${path.module}/cloud-init.yaml.tftpl", {
    reserved_ip = digitalocean_reserved_ip.address.ip_address
    k3s_channel = local.k3s_channel
  })
}

# The address the domain points to (D115). Created on its own and assigned separately, so
# that recreating the droplet keeps the address.
resource "digitalocean_reserved_ip" "address" {
  region = local.region
  lifecycle {
    prevent_destroy = true
  }
}

resource "digitalocean_reserved_ip_assignment" "vm" {
  ip_address = digitalocean_reserved_ip.address.ip_address
  droplet_id = digitalocean_droplet.vm.id
}

resource "digitalocean_firewall" "vm" {
  name        = "exhibition"
  droplet_ids = [digitalocean_droplet.vm.id]

  # Visitors: HTTP and HTTPS from anywhere, IPv4 only (D114).
  inbound_rule {
    protocol         = "tcp"
    port_range       = "80"
    source_addresses = ["0.0.0.0/0"]
  }
  inbound_rule {
    protocol         = "tcp"
    port_range       = "443"
    source_addresses = ["0.0.0.0/0"]
  }
  # The author, from each of their addresses: SSH and the Kubernetes API (D110, D123).
  inbound_rule {
    protocol         = "tcp"
    port_range       = "22"
    source_addresses = [for address in var.admin_ipv4s : "${address}/32"]
  }
  inbound_rule {
    protocol         = "tcp"
    port_range       = "6443"
    source_addresses = [for address in var.admin_ipv4s : "${address}/32"]
  }

  # Out to anywhere: package updates, images, the model provider, Let's Encrypt.
  outbound_rule {
    protocol              = "tcp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
  outbound_rule {
    protocol              = "udp"
    port_range            = "1-65535"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
  outbound_rule {
    protocol              = "icmp"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
}

# The domain's zone at DigitalOcean (D109, D111), with IPv4 records only (D114).
resource "digitalocean_domain" "site" {
  name = var.domain
}

# The bare domain and www both point to the VM.
resource "digitalocean_record" "site" {
  for_each = toset(["@", "www"])
  domain   = digitalocean_domain.site.id
  type     = "A"
  name     = each.key
  value    = digitalocean_reserved_ip.address.ip_address
}

# The firewall lets the author in from each of their addresses, and only from those (D110, D123).
# The address listed twice below appears once: the provider keeps the addresses as a set.
# Run with `bun run check:tofu`; the provider is mocked, so nothing is created.
mock_provider "digitalocean" {
  # The mock's default values are random text: droplet ids must be numbers, the reserved IP an address.
  mock_resource "digitalocean_droplet" {
    defaults = {
      id = "123"
    }
  }
  mock_resource "digitalocean_reserved_ip" {
    defaults = {
      ip_address = "192.0.2.10"
    }
  }
}

variables {
  state_passphrase    = "a-passphrase-for-tests-only"
  domain              = "example.test"
  admin_ipv4s         = ["203.0.113.7", "198.51.100.8", "203.0.113.7"]
  ssh_public_key_path = "tests/fake_key.pub"
}

run "ssh_and_the_kubernetes_api_open_to_each_admin_address_only" {
  command = plan

  assert {
    condition = alltrue([
      for port in ["22", "6443"] : anytrue([
        for rule in digitalocean_firewall.vm.inbound_rule :
        rule.port_range == port && sort(rule.source_addresses) == sort(["203.0.113.7/32", "198.51.100.8/32"])
      ])
    ])
    error_message = "Ports 22 and 6443 must allow exactly the admin addresses, each once."
  }
}

run "an_address_that_isnt_ipv4_is_refused" {
  command = plan
  variables {
    admin_ipv4s = ["203.0.113.7", "2001:db8::1"]
  }
  expect_failures = [var.admin_ipv4s]
}

run "an_empty_list_is_refused" {
  command = plan
  variables {
    admin_ipv4s = []
  }
  expect_failures = [var.admin_ipv4s]
}

# Set in the git-ignored terraform.tfvars (D116), except the passphrase, which comes from
# .env (D117). terraform.tfvars.example lists them.

variable "state_passphrase" {
  description = "Encrypts the committed state (D106). Long and random: the state is public."
  type        = string
  sensitive   = true
  validation {
    condition     = length(var.state_passphrase) >= 16
    error_message = "OpenTofu's pbkdf2 key provider needs at least 16 characters."
  }
}

variable "domain" {
  description = "The site's domain, whose DNS is DigitalOcean's (D111), such as example.com."
  type        = string
}

variable "admin_ipv4" {
  description = "The author's IPv4 address, the only one allowed to SSH and the Kubernetes API (D110, D116)."
  type        = string
  validation {
    condition     = can(cidrhost("${var.admin_ipv4}/32", 0))
    error_message = "An IPv4 address such as 203.0.113.7, without a /32."
  }
}

variable "ssh_public_key_path" {
  description = "The author's SSH public key, the only key that can log in to the VM."
  type        = string
  default     = "~/.ssh/id_ed25519.pub"
}

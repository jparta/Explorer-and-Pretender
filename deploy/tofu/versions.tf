# OpenTofu, its DigitalOcean provider, and the state's encryption (deployment doc §2).
terraform {
  required_version = "~> 1.13"

  required_providers {
    digitalocean = {
      source  = "digitalocean/digitalocean"
      version = "~> 2.109"
    }
  }

  # The state is committed to the public repository, so it's encrypted (D106). The
  # passphrase comes from TF_VAR_state_passphrase, set from the git-ignored .env (D117).
  # Never rename the key provider or the method: state written under the old names
  # couldn't be read anymore.
  encryption {
    key_provider "pbkdf2" "passphrase" {
      passphrase = var.state_passphrase
    }
    method "aes_gcm" "passphrase" {
      keys = key_provider.pbkdf2.passphrase
    }
    state {
      method   = method.aes_gcm.passphrase
      enforced = true
    }
    plan {
      method   = method.aes_gcm.passphrase
      enforced = true
    }
  }
}

# Reads its token from DIGITALOCEAN_TOKEN, set from the git-ignored .env (D117).
provider "digitalocean" {}

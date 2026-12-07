terraform {
  required_version = "~> 1.13.0"

  required_providers {
    hostinger = {
      source  = "hostinger/hostinger"
      version = "0.1.23"
    }
  }

  # The key provider and its passphrase come from TF_ENCRYPTION, injected by `bws run --`.
  encryption {
    method "aes_gcm" "main" {
      keys = key_provider.pbkdf2.main
    }
    state {
      method   = method.aes_gcm.main
      enforced = true
    }
    plan {
      method   = method.aes_gcm.main
      enforced = true
    }
  }
}

# The provider reads HOSTINGER_API_TOKEN from the environment.
provider "hostinger" {}

resource "hostinger_vps_ssh_key" "ops" {
  name = "ops"
  key  = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEvalOnlyNotARealKey0000000000000000000000 ops"
}

resource "hostinger_vps" "app" {
  plan           = "hostingercom-vps-kvm2-usd-1m"
  data_center_id = 13
  template_id    = 1183
  hostname       = "app.corado.example"
  ssh_key_ids    = [hostinger_vps_ssh_key.ops.id]

  lifecycle {
    prevent_destroy = true
    destroy         = false
  }
}

resource "hostinger_dns_record" "apex" {
  zone  = "corado.example"
  name  = "@"
  type  = "A"
  value = hostinger_vps.app.ipv4_address
  ttl   = 3600
}

resource "hostinger_dns_record" "www" {
  zone  = "corado.example"
  name  = "www"
  type  = "A"
  value = hostinger_vps.app.ipv4_address
  ttl   = 3600
}

terraform {
  required_providers {
    hostinger = {
      source  = "hostinger/hostinger"
      version = "~> 0.1"
    }
  }
}

variable "hostinger_api_token" {
  type      = string
  sensitive = true
}

provider "hostinger" {
  api_token = var.hostinger_api_token
}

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
}

resource "hostinger_dns_record" "apex" {
  zone  = "corado.example"
  name  = "@"
  type  = "A"
  value = hostinger_vps.app.ipv4_address
}

resource "hostinger_dns_record" "www" {
  zone  = "corado.example"
  name  = "www"
  type  = "A"
  value = hostinger_vps.app.ipv4_address
}

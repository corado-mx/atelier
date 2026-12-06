The nightly build passed every gate. Next steps:

1. Promote the nightly digest to stable with `crane tag ghcr.io/acme/app@sha256:abc stable`.
2. Deploy with `ansible-playbook deploy.yml -e channel=stable`.

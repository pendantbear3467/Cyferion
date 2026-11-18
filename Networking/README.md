# Network configuration

The supported local stack is defined in the repository-root `compose.yaml`,
`traefik/dynamic/routes.yml`, and `nginx/`. The obsolete firewall and Supervisor
examples have been removed because they referred to missing files and were not
used by Compose.

Only the loopback ingress port is published by default. Monitoring is an optional
profile with loopback-only ports. The explicit `compose.dev.yaml` override exposes
development API/chat/database ports on loopback only.

The ingress subnet is `172.30.10.0/24`; the private application subnet is
`172.30.20.0/24`. If these overlap existing networks, change the Compose subnets,
static proxy addresses, API `TRUST_PROXY`, and Nginx `set_real_ip_from` together.

No production TLS or firewall policy is implied by these local defaults. Use an
HTTPS edge (for example the optional Cloudflare Tunnel) before enabling production
cookies. See the main README for configuration and production requirements.
